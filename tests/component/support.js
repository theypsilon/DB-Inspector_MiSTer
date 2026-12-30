import { screen, within } from '@testing-library/react';
import { strToU8 } from 'fflate';
import { vi } from 'vitest';
import { applyInspectionFilter, loadDatabaseSourceBytes } from '../../src/lib/database.js';
import { buildArchivesIndex, buildComparison, buildFilesystemIndex, buildShownComparison } from '../../src/model/views.js';

// An element's text, with its whitespace collapsed as the page shows it.
export function text(element) {
  return element.textContent.replace(/\s+/g, ' ').trim();
}

// What the page shows for a database: its inspection, read by the app's own parser.
export async function inspect(database, name = 'test.json') {
  const loaded = await loadDatabaseSourceBytes(strToU8(JSON.stringify(database)), name);
  return loaded.inspection;
}

// The filesystem rows of a database, as the tree sections index them.
export async function filesystemRows(database, filter = '') {
  const index = buildFilesystemIndex(applyInspectionFilter(await inspect(database), filter));
  return { index, row: (name) => [...index.rowsById.values()].find((row) => row.node.name === name) };
}

// The archive rows of a database, as the Archives section indexes them.
export async function archiveRows(database, filter = '') {
  const index = buildArchivesIndex(applyInspectionFilter(await inspect(database), filter));
  return { index, row: (title) => [...index.rowsById.values()].find((row) => row.type === 'archive' && row.archive.title === title) };
}

// Databases compared as the page compares them, with the rows its sections index. Each is an object to
// parse, or an inspection.
export async function compared(databases, { filter = '', show = 'all' } = {}) {
  const loaded = await Promise.all(databases.map(async (database) => ({ inspection: database.overview ? database : await inspect(database) })));
  const comparison = buildComparison(loaded, { shared: { isSet: Boolean(filter), value: filter } });
  const shown = buildShownComparison(comparison, show);
  const filesIndex = buildFilesystemIndex(shown);
  // Without archives there is no index of them.
  const archivesIndex = buildArchivesIndex(shown);
  const [files, archives] = [filesIndex, archivesIndex].map((index) => [...(index?.rowsById.values() ?? [])]);
  return {
    databases: loaded,
    comparison,
    shown,
    filesIndex,
    archivesIndex,
    file: (name) => files.find((row) => row.node.name === name),
    archive: (title) => archives.find((row) => row.type === 'archive' && row.archive.title === title),
  };
}

// A picker entry, as the catalog, database lists and uploads list them.
export function entry(dbId, extra = {}) {
  return { key: extra.key ?? `url:${dbId}`, dbId, dbUrl: `https://example.com/${dbId}.json`, ...extra };
}

// Fetches a database from the page's Fetch card. The URL is pasted, not typed: each key would render
// the whole page again.
export async function fetchFromUrl(user, url) {
  const box = screen.getByLabelText('URL');
  await user.clear(box);
  await user.click(box);
  await user.paste(url);
  await user.click(screen.getByRole('button', { name: 'Fetch database' }));
}

// Chooses a database to compare by its URL: in `chooser`, Compare's page or its dialog.
export async function addToCompare(user, chooser, url) {
  await user.click(within(chooser).getByLabelText('URL'));
  await user.paste(url);
  await user.click(within(chooser).getByRole('button', { name: 'Add' }));
}

// A page that scrolls as a browser's does: while a dialog holds it, its body is fixed, which leaves
// nothing to scroll.
const plainScrollY = Object.getOwnPropertyDescriptor(window, 'scrollY');
export function stubScroll() {
  let top = 0;
  const settle = () => {
    if (document.body.style.position === 'fixed') top = 0;
    return top;
  };
  Object.defineProperty(window, 'scrollY', { configurable: true, get: settle });
  vi.spyOn(window, 'scrollTo').mockImplementation((_left, next) => {
    top = next;
    settle();
  });
}

export function unstubScroll() {
  Object.defineProperty(window, 'scrollY', plainScrollY);
}

// Answers the page's requests from `routes`, by URL, each an answer or a promise of one; anything else
// fails to fetch.
export function serve(routes) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input) => {
      const route = await routes[String(input)];
      if (!route) {
        throw new TypeError('Failed to fetch');
      }
      const body = typeof route.body === 'string' ? route.body : JSON.stringify(route.body);
      return new Response(body, { status: route.status ?? 200, headers: { 'content-type': route.contentType ?? 'application/json' } });
    }),
  );
}
