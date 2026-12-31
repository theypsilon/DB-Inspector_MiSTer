import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';

import { EXPLORER_ARCHIVES, catalogRoutes, database, openPage, stubScreen } from './open-page.jsx';
import { addToCompare, fetchFromUrl, text } from './support.js';

// Compare on the whole page, wired to the app model. Three and four databases are in
// compared-four.test.jsx.

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

// Two versions of a database: arcade.rbf changed, essential.rbf did not, and each has a file the other
// does not.
const VERSIONS = [
  database('versions_db', { files: { 'cores/arcade.rbf': { size: 1, hash: 'a1', tags: [1] }, 'cores/essential.rbf': { size: 1, hash: 'e', tags: [0] }, 'old/gone.rbf': { size: 1, hash: 'g', tags: [1] } } }),
  database('versions_db', { files: { 'cores/arcade.rbf': { size: 1, hash: 'a2', tags: [1] }, 'cores/essential.rbf': { size: 1, hash: 'e', tags: [0] }, 'new/added.rbf': { size: 1, hash: 'n', tags: [0] } } }),
];
const [OLD_URL, NEW_URL] = ['https://example.com/v1/db.json', 'https://example.com/v2/db.json'];
const VERSION_ROUTES = { [OLD_URL]: { body: VERSIONS[0] }, [NEW_URL]: { body: VERSIONS[1] } };
// The rows of the files and folders, each with its mark.
const comparedRows = () => [...document.querySelectorAll('#section-files .tree-entry')].map((row) => `${text(row.querySelector('.diff-mark'))} ${text(row.querySelector('h3'))}`.trim());

// Compare's page while its databases are being chosen, and its places.
const chooser = () => document.querySelector('.compare-panel');
const places = () => within(within(chooser()).getByRole('list', { name: 'Databases to compare' })).getAllByRole('listitem').map(text);
const CATALOG_ROUTES = catalogRoutes([
  { dbId: 'versions_db', url: OLD_URL, title: 'Old' },
  { dbId: 'versions_db', url: NEW_URL, title: 'New' },
]);

test('Compare with…, on a loaded database, takes it to Compare to choose the others, and shows what differs, in the link too', async () => {
  const user = openPage(`/#db=${OLD_URL}`, VERSION_ROUTES);
  expect(await screen.findByRole('heading', { name: 'versions_db' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Compare with…' }));
  expect(screen.getByRole('heading', { name: 'Choose what to compare' })).toBeTruthy();
  expect(places()).toEqual([`−versions_db${OLD_URL}`, '+Choose a database']);
  expect(window.location.hash).toBe(`#db=${OLD_URL}&compare`);

  await addToCompare(user, chooser(), NEW_URL);
  await waitFor(() => expect(places()).toEqual([`−versions_db (first)${OLD_URL}`, `+versions_db (second)${NEW_URL}`, 'Add another']));
  await user.click(within(chooser()).getByRole('button', { name: 'Compare' }));
  expect(await screen.findByRole('heading', { name: '2 compared databases' })).toBeTruthy();
  expect(chooser()).toBeNull();
  await waitFor(() => expect(window.location.hash).toBe(`#db=${OLD_URL}&db=${NEW_URL}&compare`));
  await waitFor(() => expect(comparedRows()).toEqual(['cores', '≠ arcade.rbf', '+ new', '+ added.rbf', '− old', '− gone.rbf']));

  // Everything, on request.
  await user.click(screen.getByRole('button', { name: 'All' }));
  await waitFor(() => expect(comparedRows()).toEqual(['cores', '≠ arcade.rbf', 'essential.rbf', '+ new', '+ added.rbf', '− old', '− gone.rbf']));
  expect(window.location.hash).toBe(`#db=${OLD_URL}&db=${NEW_URL}&compare=all`);

  // The other way around.
  await user.click(screen.getByRole('button', { name: 'Swap' }));
  await waitFor(() => expect(comparedRows()).toContain('− added.rbf'));
  expect(window.location.hash).toBe(`#db=${NEW_URL}&db=${OLD_URL}&compare=all`);
});

test('of what both databases have, the page shows only what is modified, or only what is the same, from its buttons or its link', async () => {
  const shown = () => text(screen.getAllByRole('button', { pressed: true }).find((button) => button.classList.contains('toggle-chip')));
  const user = openPage(`/#db=${OLD_URL}&db=${NEW_URL}&compare=modified`, VERSION_ROUTES);
  expect(await screen.findByRole('heading', { name: '2 compared databases' })).toBeTruthy();
  await waitFor(() => expect(comparedRows()).toEqual(['cores', '≠ arcade.rbf']));
  expect(shown()).toBe('Modified');
  // The folder counts what is shown in it, and the databases everything they have.
  expect([...document.querySelectorAll('#section-files .diff-tally')].map(text)).toEqual(['≠1']);
  expect(screen.getAllByRole('row').slice(1).map((row) => text(row.querySelector('td')))).toEqual(['1', '1', '1', '1']);

  await user.click(screen.getByRole('button', { name: 'Same' }));
  await waitFor(() => expect(comparedRows()).toEqual(['cores', 'essential.rbf']));
  expect(shown()).toBe('Same');
  expect(document.querySelector('#section-files .diff-tally')).toBeNull();
  expect(window.location.hash).toBe(`#db=${OLD_URL}&db=${NEW_URL}&compare=same`);

  await user.click(screen.getByRole('button', { name: 'Modified' }));
  await waitFor(() => expect(comparedRows()).toEqual(['cores', '≠ arcade.rbf']));
  expect(window.location.hash).toBe(`#db=${OLD_URL}&db=${NEW_URL}&compare=modified`);
  await user.click(screen.getByRole('button', { name: 'Differences' }));
  await waitFor(() => expect(comparedRows()).toEqual(['cores', '≠ arcade.rbf', '+ new', '+ added.rbf', '− old', '− gone.rbf']));
  expect(window.location.hash).toBe(`#db=${OLD_URL}&db=${NEW_URL}&compare`);
});

test('Compare’s catalog checks the databases that are chosen, and Clear asks before closing the compared ones', async () => {
  const mine = 'https://example.com/v3/db.json';
  const user = openPage(`/#db=${OLD_URL}&compare`, { ...VERSION_ROUTES, ...CATALOG_ROUTES, [mine]: { body: VERSIONS[1] } });
  const newest = await screen.findByRole('checkbox', { name: 'New (versions_db)' });
  const listed = () => within(chooser()).getAllByRole('checkbox').map((box) => box.getAttribute('aria-label'));
  expect(listed()).toEqual(['Old (versions_db)', 'New (versions_db)', expect.stringContaining('Extra')]);
  // A version of one of them, opened by its URL, joins them in place of none.
  await addToCompare(user, chooser(), mine);
  await waitFor(() => expect(listed()).toEqual(['example.com / v3 / db.json (versions_db)', 'Old (versions_db)', 'New (versions_db)', expect.stringContaining('Extra')]));
  await user.click(screen.getByRole('button', { name: 'Remove versions_db (second)' }));
  await waitFor(() => expect(within(chooser()).getAllByRole('checkbox').filter((box) => box.checked).map((box) => box.getAttribute('aria-label'))).toEqual(['Old (versions_db)']));
  await user.click(newest);
  await waitFor(() => expect(text(within(chooser()).getByRole('status'))).toBe('Ready to compare, or add another.'));
  expect(newest.checked).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Remove versions_db (second)' }));
  expect(newest.checked).toBe(false);
  await user.click(newest);
  await waitFor(() => expect(text(within(chooser()).getByRole('status'))).toBe('Ready to compare, or add another.'));
  await user.click(within(chooser()).getByRole('button', { name: 'Compare' }));
  expect(await screen.findByRole('heading', { name: '2 compared databases' })).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'Clear databases' }));
  const question = screen.getByRole('dialog', { name: 'Clear the compared databases?' });
  expect(text(question)).toContain('This closes the 2 compared databases and their filter');
  await user.click(within(question).getByRole('button', { name: 'Clear' }));
  expect(places()).toEqual(['−Choose a database', '+Choose a database']);
  expect(window.location.hash).toBe('#compare');
});

test('two versions of a database, selected in the catalog or opened one after the other, can be compared from the question', async () => {
  const user = openPage('/', { ...VERSION_ROUTES, ...CATALOG_ROUTES });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Browse catalog' }).disabled).toBe(false));
  await user.click(screen.getByRole('button', { name: 'Browse catalog' }));
  const catalog = screen.getByRole('dialog', { name: 'Browse database catalog' });
  await user.click(within(catalog).getByRole('checkbox', { name: 'Old (versions_db)' }));
  await user.click(within(catalog).getByRole('checkbox', { name: 'New (versions_db)' }));
  await user.click(within(screen.getByRole('dialog', { name: 'Replace the selected database?' })).getByRole('button', { name: 'Compare the two' }));
  expect(await screen.findByRole('heading', { name: '2 compared databases' })).toBeTruthy();
  expect(window.location.hash).toBe(`#db=${OLD_URL}&db=${NEW_URL}&compare`);
  await waitFor(() => expect(comparedRows()).toContain('+ added.rbf'));

  await user.click(screen.getByRole('link', { name: 'Inspect' }));
  await fetchFromUrl(user, NEW_URL);
  expect(await screen.findByRole('heading', { name: 'versions_db' })).toBeTruthy();
  await fetchFromUrl(user, OLD_URL);
  await user.click(within(await screen.findByRole('dialog', { name: 'Combine with the loaded databases?' })).getByRole('button', { name: 'Combine' }));
  await user.click(within(await screen.findByRole('dialog', { name: 'Replace the loaded database?' })).getByRole('button', { name: 'Compare the two' }));
  expect(await screen.findByRole('heading', { name: '2 compared databases' })).toBeTruthy();
  expect(window.location.hash).toBe(`#db=${NEW_URL}&db=${OLD_URL}&compare`);
  await waitFor(() => expect(comparedRows()).toContain('− added.rbf'));

  // The loaded one stays in Inspect.
  await user.click(screen.getByRole('link', { name: 'Inspect' }));
  expect(screen.getByRole('heading', { name: 'versions_db' })).toBeTruthy();
  expect(window.location.hash).toBe(`#db=${NEW_URL}`);
});

test('files are compared in the order they were given, and Add database opens the chooser over the page, which stays still', async () => {
  const user = openPage('/#compare', VERSION_ROUTES);
  expect(places()).toEqual(['−Choose a database', '+Choose a database']);
  const upload = (name, content) => new File([JSON.stringify(content)], name, { type: 'application/json' });
  await user.upload(screen.getByLabelText('Files to compare'), upload('old.json', VERSIONS[0]));
  await waitFor(() => expect(text(within(chooser()).getByRole('status'))).toBe('Choose one more database.'));
  fireEvent.drop(chooser(), { dataTransfer: { items: [], files: [upload('new.json', VERSIONS[1])], types: ['Files'] } });
  await waitFor(() => expect(text(within(chooser()).getByRole('status'))).toBe('Ready to compare, or add another.'));
  await user.click(within(chooser()).getByRole('button', { name: 'Compare' }));
  expect(await screen.findByRole('heading', { name: '2 compared databases' })).toBeTruthy();
  await waitFor(() => expect(comparedRows()).toContain('+ added.rbf'));

  await user.click(screen.getByRole('button', { name: 'Add database' }));
  expect(within(screen.getByRole('dialog', { name: 'Add a database' })).getAllByRole('listitem').map(text)).toEqual([
    '−versions_db (first)old.json',
    '+versions_db (second)new.json',
    'Add another',
  ]);
  expect(document.body.style.overflow).toBe('hidden');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.body.style.overflow).toBe('');
  expect(screen.getByRole('heading', { name: '2 compared databases' })).toBeTruthy();
});

test('FILTER, typed over a comparison, filters every database of it, and Clear empties it', async () => {
  const user = openPage(`/#db=${OLD_URL}&db=${NEW_URL}&compare`, VERSION_ROUTES);
  expect(await screen.findByRole('heading', { name: '2 compared databases' })).toBeTruthy();
  const filterSection = document.getElementById('section-filter');
  // Both have essential items.
  expect(text(filterSection)).toContain('essential stays included unless you exclude it');
  const filter = within(filterSection).getByLabelText('FILTER');
  await user.type(filter, '!essential');
  expect(filter.value).toBe('!essential');
  expect(text(filterSection)).toContain('Updating preview...');
  await waitFor(() => expect(text(filterSection)).toContain('Comparing 2 files, 2 folders, and 0 archives for this filter.'), { timeout: 3000 });
  expect(comparedRows()).toEqual(['cores', '≠ arcade.rbf', '− old', '− gone.rbf']);

  await user.click(within(filterSection).getByRole('button', { name: 'Clear' }));
  expect(filter.value).toBe('');
  await waitFor(() => expect(comparedRows()).toContain('+ added.rbf'), { timeout: 3000 });
});

test('a link to a file in a run that only one database has expands that run alone, and a new FILTER compresses it again', async () => {
  const builds = (folder) => Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`${folder}/build_${index}.rbf`, { size: 1, hash: `${folder}${index}`, tags: [1] }]));
  // Rows are below the window, so the page scrolls to the linked one.
  const scrolledTo = [];
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 5000, bottom: 5040, left: 0, right: 0, width: 0, height: 40, x: 0, y: 5000 });
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function scrollIntoView() {
    scrolledTo.push(this.id);
  });
  const user = openPage(`/#db=${OLD_URL}&db=${NEW_URL}&compare&at=files:_Old/build_7.rbf`, {
    [OLD_URL]: { body: database('versions_db', { files: { ...VERSIONS[0].files, ...builds('_Old') } }) },
    [NEW_URL]: { body: database('versions_db', { files: { ...VERSIONS[1].files, ...builds('_New') } }) },
  });
  // The first rows, a run's bar as what it does.
  const rows = () => [...document.querySelectorAll('#section-files .tree-entry')].slice(0, 5).map((row) => text(row.querySelector('h3, .tree-run-action')));
  await waitFor(() => expect(rows()).toEqual(['_New', 'Expand', '_Old', 'Compress', 'build_0.rbf']));
  await waitFor(() => expect(scrolledTo).toContain('row-database:file:_Old/build_7.rbf'));

  await user.type(screen.getByLabelText('FILTER'), '!essential');
  await waitFor(() => expect(rows()).toEqual(['_New', 'Expand', '_Old', 'Expand', 'cores']), { timeout: 3000 });

  // A link of the inspector whose file FILTER hides leaves the comparison's rows alone.
  window.history.pushState(null, '', `/#db=${OLD_URL}&filter=essential&at=files:_Old/build_7.rbf`);
  act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  expect(await screen.findByRole('heading', { name: 'versions_db' })).toBeTruthy();
  await waitFor(() => expect(rows()).toEqual(['cores', 'essential.rbf']));
  await user.click(screen.getByRole('link', { name: 'Compare' }));
  expect(rows()).toEqual(['_New', 'Expand', '_Old', 'Expand', 'cores']);
});

test('a section of a comparison with nothing to show says why', async () => {
  const [one, two] = ['https://example.com/one.json', 'https://example.com/two.json'];
  const same = { base_files_url: 'https://example.com/files/', files: { '../outside.rbf': { size: 1, hash: 'o', tags: [1] } }, folders: {} };
  const user = openPage(`/#db=${one}&db=${two}&compare`, { [one]: { body: database('one', same) }, [two]: { body: database('two', same) } });
  expect(await screen.findByRole('heading', { name: '2 compared databases' })).toBeTruthy();
  expect(text(document.getElementById('section-files'))).toContain('The compared databases have the same files and folders.');
  expect(text(document.getElementById('section-issues'))).toContain('The compared databases have the same issues and warnings.');

  await user.type(screen.getByLabelText('FILTER'), '!arcade');
  await waitFor(() => expect(text(document.getElementById('section-files'))).toContain('No files or folders match the current filter.'), { timeout: 3000 });
});

test('of what is modified, the page shows only the files, or only the folders, from its buttons or its link', async () => {
  // The second version took a tag from two folders, and changed a file in one of them.
  const version = (hash, tags) =>
    database('tags_db', { files: { 'games/CoCo2/boot.rom': { size: 1, hash } }, folders: { games: {}, 'games/3DO': { tags }, 'games/CoCo2': { tags } } });
  const routes = { [OLD_URL]: { body: version('one', [1]) }, [NEW_URL]: { body: version('two', []) } };
  const user = openPage(`/#db=${OLD_URL}&db=${NEW_URL}&compare=modified-files`, routes);
  expect(await screen.findByRole('heading', { name: '2 compared databases' })).toBeTruthy();
  const row = (name) => [...document.querySelectorAll('#section-files .tree-entry')].find((entry) => text(entry.querySelector('h3')) === name);
  const tagsOf = (name) => [...row(name).querySelectorAll('.tag-chip')].map((chip) => chip.firstChild.textContent);
  const which = (name) => user.click(within(screen.getByRole('group', { name: 'Modified' })).getByRole('button', { name }));

  await waitFor(() => expect(comparedRows()).toEqual(['games', '≠ CoCo2', '≠ boot.rom']));
  expect([...document.querySelectorAll('#section-files .diff-tally')].map(text)).toEqual(['≠1', '≠1']);
  // The folder is there for its file: what differs in it waits for its details.
  expect(tagsOf('CoCo2')).toEqual([]);
  await user.click(within(row('CoCo2')).getByRole('button', { name: 'Show details' }));
  await waitFor(() => expect(tagsOf('CoCo2')).toEqual(['− arcade']));

  await which('Folders');
  await waitFor(() => expect(comparedRows()).toEqual(['games', '≠ 3DO', '≠ CoCo2']));
  expect([tagsOf('3DO'), tagsOf('CoCo2')]).toEqual([['− arcade'], ['− arcade']]);
  expect(window.location.hash).toBe(`#db=${OLD_URL}&db=${NEW_URL}&compare=modified-folders`);
  await which('Files');
  await waitFor(() => expect(comparedRows()).toEqual(['games', '≠ CoCo2', '≠ boot.rom']));
  expect(window.location.hash).toBe(`#db=${OLD_URL}&db=${NEW_URL}&compare=modified-files`);

  // It is of what is modified alone, and Modified starts with everything that is.
  await user.click(screen.getByRole('button', { name: 'Same' }));
  await waitFor(() => expect(screen.queryByRole('group', { name: 'Modified' })).toBeNull());
  await user.click(screen.getByRole('button', { name: 'Modified' }));
  await waitFor(() => expect(comparedRows()).toEqual(['games', '≠ 3DO', '≠ CoCo2', '≠ boot.rom']));
  expect(window.location.hash).toBe(`#db=${OLD_URL}&db=${NEW_URL}&compare=modified`);
});

test('a section with nothing modified, or nothing the same, to show says so, and Archives goes', async () => {
  const archive = {
    description: 'Bundle',
    extract: 'all',
    target_folder: 'games/',
    archive_file: { url: 'https://example.com/a.zip', size: 1, hash: 'h' },
    summary_inline: { files: {}, folders: {} },
  };
  const [one, two] = ['https://example.com/one.json', 'https://example.com/two.json'];
  // Each has an issue and an archive of its own, a file that the other has not, and another version of the
  // file inside an archive of both.
  const both = (name) => ({ ...archive, summary_inline: { files: { 'games/a.bin': { arc_id: 'both', arc_at: 'a.bin', size: 1, hash: name } }, folders: { games: { arc_id: 'both' } } } });
  const own = (name) => ({ files: { [`${name}.rbf`]: { size: 1, hash: 'o' }, [`/${name}.rbf`]: { size: 1, hash: 'o' } }, folders: { [name]: {} }, archives: { [name]: archive, both: both(name) } });
  const user = openPage(`/#db=${one}&db=${two}&compare`, { [one]: { body: database('one', own('one')) }, [two]: { body: database('two', own('two')) } });
  expect(await screen.findByRole('heading', { name: '2 compared databases' })).toBeTruthy();
  const section = (name) => document.getElementById(`section-${name}`);
  expect(section('archives')).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'Modified' }));
  // What is modified is in Archives, in the one of both: the archives of each are gone.
  await waitFor(() => expect(text(section('files'))).toContain('The modified files and folders are all inside archives.'));
  expect(within(section('archives')).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual(['both', 'games', 'a.bin']);
  await user.click(screen.getByRole('button', { name: 'Folders' }));
  await waitFor(() => expect(text(section('files'))).toContain('The folders that the compared databases share are the same.'));
  expect(section('archives')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Same' }));
  await waitFor(() => expect(text(section('files'))).toContain('Nothing here is the same in both databases.'));
  expect(text(section('issues'))).toContain('Nothing here is the same in both databases.');
  expect(section('archives')).toBeNull();
});

test('a compared file whose tags differ keeps them on its line on a narrow screen, and for its details on a phone', async () => {
  const screenSize = stubScreen('phone');
  const tagged = (tags) => database('versions_db', { files: { 'x.rbf': { size: 1, hash: 'x', tags } }, folders: {} });
  const user = openPage(`/#db=${OLD_URL}&db=${NEW_URL}&compare`, { [OLD_URL]: { body: tagged([0]) }, [NEW_URL]: { body: tagged([0, 1]) } });
  const row = await waitFor(() => {
    const [found] = document.querySelectorAll('#section-files .tree-entry');
    expect(found).toBeTruthy();
    return found;
  });
  const tags = () => [...row.querySelectorAll('.tag-chip')].map((chip) => chip.firstChild.textContent);
  expect(tags()).toEqual([]);
  await user.click(row.querySelector('h3'));
  expect(tags()).toEqual(['+ arcade', 'essential']);
  await user.click(row.querySelector('h3'));
  expect(tags()).toEqual([]);
  screenSize.resize('narrow');
  expect(tags()).toEqual(['+ arcade']);
});

test('a comparison has the databases’ FILTER and terms, but no size estimate, explorer or install dialog of its own', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const user = openPage(`/#db=${OLD_URL}&db=${NEW_URL}&compare`, VERSION_ROUTES);
  expect(await screen.findByRole('heading', { name: '2 compared databases' })).toBeTruthy();
  const filterSection = document.getElementById('section-filter');
  expect(text(filterSection)).toContain('Applies to every compared database, in place of its default filter.');
  expect(text(filterSection)).toContain('Comparing the full databases: 4 files, 3 folders, 0 archives.');
  expect(within(filterSection).queryByRole('combobox')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Explorer' })).toBeNull();
  expect(document.getElementById('section-collisions')).toBeNull();
  act(() => window.install_all());
  expect(warn).toHaveBeenCalledWith('install_all(): Compare installs nothing. Go to Inspect first.');
  expect(screen.queryByRole('dialog')).toBeNull();

  await user.click(within(filterSection).getByRole('button', { name: 'Terms' }));
  const terms = screen.getByRole('dialog', { name: 'Filter terms' });
  expect(text(terms.querySelector('.helper-copy'))).toContain('Keep or exclude the terms of the compared databases in the FILTER they share.');
  // Each term says which of them have it.
  expect(text(terms)).toContain('versions_db (second)');
  await user.click(within(terms).getByRole('button', { name: 'Keep essential' }));
  // Of the four files the two versions have between them, the filter leaves two.
  await waitFor(() => expect(text(terms)).toContain('2 of 4 files'), { timeout: 3000 });
  await user.click(within(terms).getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(window.location.hash).toBe(`#db=${OLD_URL}&db=${NEW_URL}&compare&filter=essential`), { timeout: 3000 });
  await waitFor(() => expect(comparedRows()).toEqual(['+ new', '+ added.rbf']));
});

test('two versions of a database cannot be combined, and removing one leaves the other to choose what to compare it with', async () => {
  const user = openPage(`/#db=${OLD_URL}&db=${NEW_URL}&compare`, VERSION_ROUTES);
  expect(await screen.findByRole('heading', { name: '2 compared databases' })).toBeTruthy();
  // They share their db_id.
  expect(screen.queryByRole('button', { name: 'Combine' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Remove versions_db (first)' }));
  expect(places()).toEqual([`−versions_db${NEW_URL}`, '+Choose a database']);
  expect(window.location.hash).toBe(`#db=${NEW_URL}&compare`);
  expect(document.querySelector('#section-files')).toBeNull();
});

test('two databases with the same files say so, and compared ones with different db_ids can be combined', async () => {
  const [alpha, beta] = ['https://example.com/alpha.json', 'https://example.com/beta.json'];
  const same = { base_files_url: 'https://example.com/files/' };
  const user = openPage(`/#db=${alpha}&db=${beta}&compare`, { [alpha]: { body: database('alpha', same) }, [beta]: { body: database('beta', same) } });
  expect(await screen.findByRole('heading', { name: '2 compared databases' })).toBeTruthy();
  expect(text(document.getElementById('section-files'))).toContain('The compared databases have the same files and folders.');

  await user.click(screen.getByRole('button', { name: 'Combine' }));
  expect(await screen.findByRole('heading', { name: '2 combined databases' })).toBeTruthy();
  await waitFor(() => expect(window.location.hash).toBe(`#db=${alpha}&db=${beta}`));
  // Compare keeps them.
  await user.click(screen.getByRole('link', { name: 'Compare' }));
  expect(screen.getByRole('heading', { name: '2 compared databases' })).toBeTruthy();
});

test('Combine asks first when Inspect has others', async () => {
  const [alpha, beta] = ['https://example.com/alpha.json', 'https://example.com/beta.json'];
  const user = openPage(`/#db=${OLD_URL}`, { ...VERSION_ROUTES, [alpha]: { body: database('alpha') }, [beta]: { body: database('beta') } });
  expect(await screen.findByRole('heading', { name: 'versions_db' })).toBeTruthy();
  window.history.pushState(null, '', `/#db=${alpha}&db=${beta}&compare`);
  act(() => window.dispatchEvent(new PopStateEvent('popstate')));
  await user.click(await screen.findByRole('button', { name: 'Combine' }));
  const dialog = screen.getByRole('dialog', { name: 'Combine with the loaded databases?' });
  expect(text(dialog)).toContain('This database is already loaded in Inspect: versions_db.');
  expect(text(dialog)).toContain('Load the 2 compared databases alone');
  await user.click(within(dialog).getByRole('button', { name: 'Combine' }));
  expect(await screen.findByRole('heading', { name: '3 combined databases' })).toBeTruthy();
});

test('the terms count the files of what the page shows: a path combined databases install once, and what each archive has when they are compared', async () => {
  const [alpha, beta] = ['https://example.com/alpha.json', 'https://example.com/beta.json'];
  // The same file, in an archive of each database.
  const withArchive = (id) => {
    const { flows_archive: archive } = EXPLORER_ARCHIVES.archives;
    return { archives: { [id]: { ...archive, summary_inline: { files: { 'games/flows/untagged.bin': { arc_id: id, size: 100, hash: 'u' } }, folders: {} } } } };
  };
  const user = openPage(`/#db=${alpha}&db=${beta}`, {
    [alpha]: { body: database('alpha', withArchive('alpha_archive')) },
    [beta]: { body: database('beta', withArchive('beta_archive')) },
  });
  const showsFiles = async (count) => {
    await user.click(within(document.getElementById('section-filter')).getByRole('button', { name: 'Terms' }));
    const terms = screen.getByRole('dialog', { name: 'Filter terms' });
    await waitFor(() => expect(text(terms)).toContain(`Matches all ${count} files`), { timeout: 3000 });
    await user.click(within(terms).getByRole('button', { name: 'Done' }));
  };
  expect(await screen.findByRole('heading', { name: '2 combined databases' })).toBeTruthy();
  await showsFiles(3);
  expect(screen.getAllByRole('button', { name: 'Explorer' })).toHaveLength(2);
  // Nothing is being compared yet, so Compare starts with these.
  await user.click(screen.getByRole('link', { name: 'Compare' }));
  expect(await screen.findByRole('heading', { name: '2 compared databases' })).toBeTruthy();
  await showsFiles(4);
  // The explorer shows the card they would leave together, which compared databases do not share.
  expect(document.getElementById('section-archives')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Explorer' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Combine' }));
  expect(await screen.findByRole('heading', { name: '2 combined databases' })).toBeTruthy();
  await showsFiles(3);
});
