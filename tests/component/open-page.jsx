import { StrictMode } from 'react';
import { act, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

import App from '../../src/App.jsx';
import { NARROW_SCREEN_QUERY, PHONE_SCREEN_QUERY } from '../../src/lib/utils.js';
import { serve } from './support.js';

// The whole page in jsdom, with fetch answered from `routes`. jsdom has no layout, so its tests check
// what the page asks for (renders, questions, scrolls, addresses), not where things land; the
// journeys check that in a browser.

// The page as main.jsx renders it: in StrictMode, which mounts it twice and runs its effects twice,
// in development builds only. The journeys run the production build, so this is where it is checked.
export function openPage(path, routes) {
  window.history.replaceState(null, '', path);
  serve(routes);
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  return userEvent.setup();
}

// A database with an essential and an arcade file.
export const database = (dbId, extra = {}) => ({
  db_id: dbId,
  v: 1,
  timestamp: 1710000000,
  base_files_url: `https://example.com/${dbId}/`,
  tag_dictionary: { essential: 0, arcade: 1 },
  files: {
    'cores/essential.rbf': { size: 1024, hash: 'h1', tags: [0] },
    'cores/arcade.rbf': { size: 2048, hash: 'h2', tags: [1] },
  },
  folders: { 'cores/': {} },
  ...extra,
});

// The routes that answer the page's catalog with these databases (db_id, url and title), and one more
// from its second source.
export const catalogRoutes = (databases) => ({
  'https://raw.githubusercontent.com/theypsilon/Update_All_MiSTer/master/src/update_all/databases.py': {
    contentType: 'text/plain',
    body: databases.map(({ dbId, url, title }, index) => `self.DB_${index} = Database(db_id='${dbId}', db_url='${url}', title='${title}')`).join('\n'),
  },
  'https://raw.githubusercontent.com/theypsilon/MultiDatabases_MiSTer/main/README.md': {
    contentType: 'text/markdown',
    body: `| [Extra](extra/) | Extra files | [Inspect](https://theypsilon.github.io/DB-Inspector_MiSTer/?database-url=${encodeURIComponent('https://example.com/extra/db.json')}) |\n`,
  },
});

// An archive that installs into a folder of its own, as the explorer shows it.
export const EXPLORER_ARCHIVES = {
  archives: {
    flows_archive: {
      description: 'Flows archive',
      format: 'zip',
      extract: 'all',
      target_folder: 'games/flows/',
      archive_file: { url: 'https://example.com/flows.zip', size: 4096, hash: 'ah' },
      summary_inline: { files: { 'games/flows/untagged.bin': { arc_id: 'flows_archive', size: 100, hash: 'u' } }, folders: {} },
    },
  },
};

// A window as wide as `width` says ('narrow', 960px and narrower, or 'phone'), as matchMedia tells
// the page's screen queries, and tells again when `resize` changes it.
export function stubScreen(width) {
  let current = width;
  const listeners = new Map([[NARROW_SCREEN_QUERY, new Set()], [PHONE_SCREEN_QUERY, new Set()]]);
  const matches = (query) => (query === NARROW_SCREEN_QUERY && current !== 'wide') || (query === PHONE_SCREEN_QUERY && current === 'phone');
  vi.stubGlobal('matchMedia', (query) => ({
    media: query,
    get matches() {
      return matches(query);
    },
    addEventListener: (type, listener) => listeners.get(query)?.add(listener),
    removeEventListener: (type, listener) => listeners.get(query)?.delete(listener),
  }));
  return {
    resize(next) {
      act(() => {
        current = next;
        for (const [query, set] of listeners) set.forEach((listener) => listener({ media: query, matches: matches(query) }));
      });
    },
  };
}
