import { StrictMode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import App from '../../src/App.jsx';
import { addToDialog, fetchFromUrl, serve, text } from './support.js';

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
// Four to compare, and one more.
const DATABASES = [
  database('alpha', { 'all.rbf': 'same', 'changed.rbf': 'one', 'some.rbf': 's' }),
  database('beta', { 'all.rbf': 'same', 'changed.rbf': 'two', 'some.rbf': 's' }),
  database('gamma', { 'all.rbf': 'same', 'changed.rbf': 'one' }),
  database('delta', { 'all.rbf': 'same', 'changed.rbf': 'three', 'own.rbf': 'o' }),
  database('epsilon', { 'epsilon.rbf': 'e' }),
];

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

// Opens the page on the first `count` databases, compared or combined.
async function openFirst(count, mode = 'compared') {
  const link = DATABASES.slice(0, count).map(({ db_id: dbId }) => `db=${urlOf(dbId)}`).join('&');
  window.history.replaceState(null, '', `/#${link}${mode === 'compared' ? '&compare' : ''}`);
  serve(Object.fromEntries(DATABASES.map((body) => [urlOf(body.db_id), { body }])));
  render(<StrictMode><App /></StrictMode>);
  expect(await screen.findByRole('heading', { name: `${count} ${mode} databases` })).toBeTruthy();
  return userEvent.setup();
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
  const dialog = screen.getByRole('dialog', { name: 'Compare databases' });
  const places = () => within(within(dialog).getByRole('list', { name: 'Databases to compare' })).getAllByRole('listitem').map(text);
  expect(places().map((place) => place.replace(/https.*/, ''))).toEqual(['Aalpha', 'Bbeta', 'Cgamma', 'Add another']);
  await addToDialog(user, dialog, urlOf('delta'));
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

test('the question before leaving four compared databases names them all, and removing one gives the others new letters', async () => {
  const user = await openFirst(4);
  await fetchFromUrl(user, urlOf('alpha'));
  const question = await screen.findByRole('dialog', { name: 'Close the comparison?' });
  expect(text(question)).toContain('These databases are already loaded: alpha, beta, gamma, delta.');
  // It offers no comparison with a fifth.
  expect(text(question)).toContain('Only four databases can be compared at a time.');
  await user.click(within(question).getByRole('button', { name: 'Cancel' }));

  await user.click(screen.getByRole('button', { name: 'Remove beta' }));
  expect(await screen.findByRole('heading', { name: '3 compared databases' })).toBeTruthy();
  expect(cards()).toEqual(['A alpha var(--side-a)', 'B gamma var(--side-b)', 'C delta var(--side-c)']);
});

test('combined databases can be compared while there are four or fewer', async () => {
  const user = await openFirst(4, 'combined');
  await user.click(within(document.querySelector('#section-database')).getByRole('button', { name: 'Compare' }));
  expect(await screen.findByRole('heading', { name: '4 compared databases' })).toBeTruthy();
  cleanup();

  await openFirst(5, 'combined');
  expect(within(document.querySelector('#section-database')).queryByRole('button', { name: 'Compare' })).toBeNull();
});
