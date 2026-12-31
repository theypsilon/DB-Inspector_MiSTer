import { afterEach, expect, test, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';

import { openPage } from './open-page.jsx';
import { addToCompare, text } from './support.js';

// Comparing three and four databases, on the whole page. Two are in page.test.jsx.

const urlOf = (dbId) => `https://example.com/${dbId}.json`;
const database = (dbId, files) => ({
  db_id: dbId,
  v: 1,
  timestamp: 1710000000,
  base_files_url: 'https://example.com/files/',
  files: Object.fromEntries(Object.entries(files).map(([path, hash]) => [path, { hash, size: 1 }])),
  folders: {},
});
// Four to compare.
const DATABASES = [
  database('alpha', { 'all.rbf': 'same', 'changed.rbf': 'one', 'some.rbf': 's' }),
  database('beta', { 'all.rbf': 'same', 'changed.rbf': 'two', 'some.rbf': 's' }),
  database('gamma', { 'all.rbf': 'same', 'changed.rbf': 'one' }),
  database('delta', { 'all.rbf': 'same', 'changed.rbf': 'three', 'own.rbf': 'o' }),
];

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

// Opens the page on the first `count` databases, compared.
async function openFirst(count) {
  const link = DATABASES.slice(0, count).map(({ db_id: dbId }) => `db=${urlOf(dbId)}`).join('&');
  const user = openPage(`/#${link}&compare`, Object.fromEntries(DATABASES.map((body) => [urlOf(body.db_id), { body }])));
  expect(await screen.findByRole('heading', { name: `${count} compared databases` })).toBeTruthy();
  return user;
}

const rows = () => [...document.querySelectorAll('#section-files .tree-entry')].map((row) => `${text(row.querySelector('.diff-mark'))} ${text(row.querySelector('h3'))}`);
const cards = () => [...document.querySelectorAll('.comparison-card')].map((card) => `${text(card.querySelector('.diff-mark'))} ${text(card.querySelector('h3'))} ${card.style.getPropertyValue('--diff')}`);

test('three databases, and a fourth, are compared as two are, with a letter and a color each', async () => {
  const user = await openFirst(3);
  expect(cards()).toEqual(['A alpha var(--side-a)', 'B beta var(--side-b)', 'C gamma var(--side-c)']);
  await waitFor(() => expect(rows()).toEqual(['≠ changed.rbf', 'AB some.rbf']));
  // Their marks are wider, and their cards narrower.
  expect(document.querySelector('.results-stack').classList.contains('comparing-many')).toBe(true);
  // Only two trade places.
  expect(screen.queryByRole('button', { name: 'Swap' })).toBeNull();

  // The dialog has the three, and a place for one more.
  await user.click(screen.getByRole('button', { name: 'Add database' }));
  const dialog = screen.getByRole('dialog', { name: 'Add a database' });
  const places = () => within(within(dialog).getByRole('list', { name: 'Databases to compare' })).getAllByRole('listitem').map(text);
  expect(places().map((place) => place.replace(/https.*/, ''))).toEqual(['Aalpha', 'Bbeta', 'Cgamma', 'Add another']);
  await addToCompare(user, dialog, urlOf('delta'));
  await waitFor(() => expect(places().at(-1)).toBe(`Ddelta${urlOf('delta')}`));
  await user.click(within(dialog).getByRole('button', { name: 'Compare' }));
  expect(await screen.findByRole('heading', { name: '4 compared databases' })).toBeTruthy();
  expect(cards().at(-1)).toBe('D delta var(--side-d)');
  await waitFor(() => expect(rows()).toEqual(['≠ changed.rbf', 'D own.rbf', 'AB some.rbf']));
  const changed = [...document.querySelectorAll('#section-files .tree-entry')][0];
  expect([...changed.querySelectorAll('.diff-version')].map(text)).toEqual(['ACone', 'Btwo', 'Dthree']);
  // Four is all there is room for.
  expect(screen.queryByRole('button', { name: 'Add database' })).toBeNull();
});

test('of four databases, what some of them have but not alike is modified too, all of it on view, and only what they all have alike is the same', async () => {
  const names = Array.from({ length: 6 }, (_, index) => `core_${index}.rbf`);
  const versions = (hash) => Object.fromEntries(names.map((name) => [name, hash]));
  const alike = { 'all.rbf': 'same' };
  const bodies = [
    { ...database('alpha', { ...alike, ...versions('one'), 'pair.rbf': 'p' }), folders: { saves: { tags: ['first'] } } },
    { ...database('beta', { ...alike, ...versions('two'), 'pair.rbf': 'p' }), folders: { saves: { tags: ['second'] } } },
    database('gamma', { ...alike, 'own.rbf': 'o' }),
    database('delta', alike),
  ];
  const link = bodies.map(({ db_id: dbId }) => `db=${urlOf(dbId)}`).join('&');
  const user = openPage(`/#${link}&compare`, Object.fromEntries(bodies.map((body) => [urlOf(body.db_id), { body }])));
  expect(await screen.findByRole('heading', { name: '4 compared databases' })).toBeTruthy();
  // Among what differs they are a run, which starts compressed.
  await waitFor(() => expect(document.querySelectorAll('.tree-run')).toHaveLength(1));

  await user.click(screen.getByRole('button', { name: 'Modified' }));
  await waitFor(() => expect(rows()).toEqual(['AB saves', ...names.map((name) => `AB ${name}`)]));
  expect(document.querySelector('.tree-run')).toBeNull();
  const ofFirstRow = (part) => [...document.querySelector('#section-files .tree-entry').querySelectorAll(part)].map((element) => element.firstChild.textContent);
  expect(ofFirstRow('.tag-chip')).toEqual(['A first', 'B second']);
  // Only the files of it, or only the folders.
  await user.click(screen.getByRole('button', { name: 'Files' }));
  await waitFor(() => expect(rows()).toEqual(names.map((name) => `AB ${name}`)));
  expect([...document.querySelector('#section-files .tree-entry').querySelectorAll('.diff-version')].map(text)).toEqual(['Aone', 'Btwo']);
  await user.click(screen.getByRole('button', { name: 'Folders' }));
  await waitFor(() => expect(rows()).toEqual(['AB saves']));
  await user.click(screen.getByRole('button', { name: 'Same' }));
  await waitFor(() => expect(rows()).toEqual([' all.rbf']));
  expect(window.location.hash).toBe(`#${link}&compare=same`);
});

test('removing one of four gives the others new letters, and room for another', async () => {
  const user = await openFirst(4);
  await user.click(screen.getByRole('button', { name: 'Remove beta' }));
  expect(await screen.findByRole('heading', { name: '3 compared databases' })).toBeTruthy();
  expect(cards()).toEqual(['A alpha var(--side-a)', 'B gamma var(--side-b)', 'C delta var(--side-c)']);
  expect(screen.getByRole('button', { name: 'Add database' })).toBeTruthy();
});
