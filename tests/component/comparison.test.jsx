import { describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import ComparisonOverview from '../../src/components/ComparisonOverview.jsx';
import IssuesSection from '../../src/components/IssuesSection.jsx';
import TreeEntryRow from '../../src/components/tree/TreeEntryRow.jsx';
import MetadataList from '../../src/components/ui/MetadataList.jsx';
import { createSideGroups, describeSides } from '../../src/lib/compare.js';
import { compared, inspect, text } from './support.js';

const COMMITS = ['1'.repeat(40), '2'.repeat(40)];

const database = (dbId, content = {}) => ({
  db_id: dbId,
  v: 1,
  timestamp: 1710000000,
  base_files_url: `https://raw.githubusercontent.com/owner/repo/${COMMITS[0]}/`,
  files: {},
  folders: {},
  ...content,
});

const archive = (id, hash, files) => ({
  description: id,
  format: 'zip',
  extract: 'all',
  target_folder: `games/${id}/`,
  archive_file: { url: `https://example.com/${id}.zip`, size: 10, hash },
  summary_inline: {
    files: Object.fromEntries(Object.entries(files).map(([name, fileHash]) => [`games/${id}/${name}`, { arc_id: id, size: 1, hash: fileHash }])),
    folders: { 'games/': { arc_id: id }, [`games/${id}/`]: { arc_id: id } },
  },
});

const OLD = database('Coin-OpCollection/Distribution-MiSTerFPGA', {
  files: {
    '_Arcade/changed.rbf': { hash: 'aaaa', size: 1000, tags: ['arcade', 'beta'] },
    '_Arcade/same.rbf': { hash: 'same', size: 5, tags: ['arcade'] },
    '_Old/deep/gone.rbf': { hash: 'gone', size: 5 },
  },
  folders: { _Arcade: {}, _Old: {}, '_Old/deep': {} },
  archives: { cheats: archive('cheats', 'zip-1', { 'a.bin': 'a' }), gone: archive('gone', 'g', { 'g.bin': 'g' }) },
});
const NEW = database('Coin-OpCollection/Distribution-MiSTerFPGA', {
  base_files_url: `https://raw.githubusercontent.com/owner/repo/${COMMITS[1]}/`,
  files: {
    '_Arcade/changed.rbf': { hash: 'bbbb', size: 2000, tags: ['arcade', 'stable'] },
    '_Arcade/same.rbf': { hash: 'same', size: 5, tags: ['arcade'] },
    '_Arcade/added.rbf': { hash: 'added', size: 5 },
  },
  folders: { _Arcade: {} },
  archives: { cheats: archive('cheats', 'zip-2', { 'a.bin': 'a2', 'b.bin': 'b' }) },
});

function renderRow(row, props = {}) {
  const { container, unmount } = render(
    <TreeEntryRow
      row={row}
      collapsed={false}
      detailsVisible={false}
      highlighted={false}
      onToggleCollapsed={() => {}}
      onToggleDetails={() => {}}
      onSetRowState={() => {}}
      onAnchorRow={() => {}}
      {...props}
    />,
  );
  return { element: /** @type {HTMLElement} */ (container.firstElementChild), unmount };
}

// Each field of a row: its label, then its value, or the versions of it, each with its mark.
const fieldsOf = (element) =>
  [...element.querySelectorAll('.metadata-item')].map((item) => {
    const versions = [...item.querySelectorAll('.diff-version')];
    const value = item.querySelector('dd');
    return [text(item.querySelector('dt')), ...(versions.length ? versions.map((version) => `${text(version.querySelector('.diff-mark'))} ${text(version.querySelector('.diff-version-value'))}`) : [text(value)])];
  });
// Its tags, each with the mark of those that have it when not all do.
const tagsOf = (element) => [...element.querySelectorAll('.tag-chip')].map((chip) => chip.firstChild.textContent);
const marksOf = (element) => within(element).queryAllByRole('img').map((mark) => [text(mark), mark.getAttribute('aria-label')]);
// The colors something is given: which database's.
const sideOf = (element) => element.style.getPropertyValue('--diff');

describe('the rows of compared databases', () => {
  test('an entry only one of them has is all in its color, and so is everything inside it', async () => {
    const { file } = await compared([OLD, NEW]);
    for (const name of ['_Old', 'deep', 'gone.rbf']) {
      const { element, unmount } = renderRow(file(name));
      expect(element.classList.contains('tree-entry-diff'), name).toBe(true);
      expect(sideOf(element)).toBe('var(--side-a)');
      expect(marksOf(element)[0]).toEqual(['−', 'Only in Coin-OpCollection/Distribution-MiSTerFPGA (first)']);
      unmount();
    }

    const { element } = renderRow(file('added.rbf'));
    expect([element.classList.contains('tree-entry-diff'), sideOf(element)]).toEqual([true, 'var(--side-b)']);
    expect(marksOf(element)).toEqual([['+', 'Only in Coin-OpCollection/Distribution-MiSTerFPGA (second)']]);
    // What it is needs no comparing: its details wait, as always.
    expect(fieldsOf(element)).toEqual([]);
  });

  test('an entry they all have but not alike shows what differs inside its description, without its details', async () => {
    const { file } = await compared([OLD, NEW]);
    const { element } = renderRow(file('changed.rbf'));

    expect(element.classList.contains('tree-entry-diff')).toBe(false);
    expect(marksOf(element)[0]).toEqual(['≠', 'Different']);
    expect(fieldsOf(element)).toEqual([
      ['MD5 HASH', '− aaaa', '+ bbbb'],
      ['Size', '− 1000 B (1,000 bytes)', '+ 2.0 KB (2,000 bytes)'],
    ]);
    expect([...element.querySelectorAll('.diff-version')].map(sideOf)).toEqual(['var(--side-a)', 'var(--side-b)', 'var(--side-a)', 'var(--side-b)']);
    // So do its tags, of which it shows those that differ, each with the mark and color of the database that
    // has it, and its tooltip says so.
    const chips = [...element.querySelectorAll('.tag-chip')];
    expect(tagsOf(element)).toEqual(['− beta', '+ stable']);
    expect(chips.map((chip) => chip.classList.contains('tag-chip-diff'))).toEqual([true, true]);
    expect(chips.map(sideOf)).toEqual(['var(--side-a)', 'var(--side-b)']);
    expect(chips.map((chip) => chip.querySelector('.chip-tooltip').textContent)).toEqual([
      'Only in Coin-OpCollection/Distribution-MiSTerFPGA (first)',
      'Only in Coin-OpCollection/Distribution-MiSTerFPGA (second)',
    ]);
  });

  test('its tags show only when they differ, all that do, until its details show or the find-in-page match is in one of them', async () => {
    const tagged = (own) =>
      database('tags_db', {
        files: { 'cores/alike.rbf': { hash: own[0], size: 1, tags: ['arcade', 'jt'] }, 'cores/tags.rbf': { hash: 'x', size: 1, tags: ['arcade', ...own] } },
        folders: { cores: { tags: ['cores'] }, [`only_${own[0]}`]: { tags: ['cores'] } },
      });
    const { file } = await compared([tagged(['one', 'two', 'three']), tagged(['uno', 'dos', 'tres'])]);
    const shown = (name, props) => {
      const { element, unmount } = renderRow(file(name), props);
      const tags = tagsOf(element);
      const buttons = [...element.querySelectorAll('.tag-chip-toggle')].map(text);
      unmount();
      return [...tags, ...buttons];
    };
    // Whether it is a file or a folder, and all of them have it or not; not even an empty line stays.
    for (const name of ['alike.rbf', 'cores', 'only_one']) {
      expect(shown(name), name).toEqual([]);
      expect(renderRow(file(name)).element.querySelector('.primary-row'), name).toBeNull();
    }
    const differing = ['− one', '− two', '− three', '+ uno', '+ dos', '+ tres'];
    // However many fit on its line.
    expect(shown('tags.rbf', { tagsShown: 2 })).toEqual(differing);

    for (const all of [{ detailsVisible: true }, { tagsRevealed: true }]) {
      expect(shown('alike.rbf', all)).toEqual(['jt', 'arcade']);
      expect(shown('cores', all)).toEqual(['cores']);
      expect(shown('tags.rbf', all)).toEqual([...differing, 'arcade']);
    }
  });

  test('its details show everything, with each version of what differs; a URL that only changes its commit differs without colors', async () => {
    const { file } = await compared([OLD, NEW]);
    const { element } = renderRow(file('changed.rbf'), { detailsVisible: true });
    const fields = Object.fromEntries(fieldsOf(element).map(([label, ...values]) => [label, values]));
    expect(fields['MD5 HASH']).toEqual(['− aaaa', '+ bbbb']);
    expect(fields.Overwrite).toEqual(['Yes']);

    const url = (commit) => `https://raw.githubusercontent.com/owner/repo/${commit}/_Arcade/changed.rbf`;
    expect(fields['Download URL']).toEqual([`− ${url(COMMITS[0])}`, `+ ${url(COMMITS[1])}`]);
    const minor = element.querySelector('.diff-versions-minor');
    expect(within(minor).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(COMMITS.map(url));
    expect([...minor.querySelectorAll('.diff-version')].map(sideOf)).toEqual(['', '']);
    // Only the commit stands out.
    expect([...minor.querySelectorAll('.diff-changed-part')].map(text)).toEqual(COMMITS);

    // A file that is the same shows such a URL too, only in its details.
    const same = renderRow(file('same.rbf'), { detailsVisible: true }).element;
    expect(same.querySelectorAll('.diff-versions-minor')).toHaveLength(1);
  });

  test('an entry that is the same has no mark, only the room for one, and nothing marks the rows of databases that are not compared', async () => {
    const { file } = await compared([OLD, NEW]);
    const same = renderRow(file('same.rbf')).element;
    expect(marksOf(same)).toEqual([]);
    expect(same.querySelectorAll('.diff-mark')).toHaveLength(1);
    expect(same.querySelector('.diff-mark').getAttribute('aria-hidden')).toBe('true');
    expect(fieldsOf(same)).toEqual([]);

    const row = file('same.rbf');
    const alone = renderRow({ ...row, node: { ...row.node, comparison: undefined } }).element;
    expect(alone.querySelector('.diff-mark, .diff-tally, .tag-chip-diff')).toBeNull();

    // Nor does a folder with nothing to count.
    const twice = await compared([OLD, OLD]);
    expect(renderRow(twice.file('_Arcade')).element.querySelector('.diff-tally')).toBeNull();
  });

  test('an archive marks the issues that only some of them have', async () => {
    const { summary_inline: summary, ...cheats } = archive('cheats', 'zip-1', { 'a.bin': 'a' });
    const withIssue = { ...cheats, summary_inline: { ...summary, folders: { ...summary.folders, 'games/cheats/': { arc_id: 'other' } } } };
    const { archive: archiveRow } = await compared([OLD, { ...OLD, archives: { ...OLD.archives, cheats: withIssue } }]);
    const { element } = renderRow(archiveRow('cheats'));
    const issues = [...element.querySelectorAll('.inline-issues .issue')].filter((issue) => issue.querySelector('.diff-mark'));
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.map((issue) => sideOf(issue.querySelector('.diff-mark')))).toEqual(issues.map(() => 'var(--side-b)'));
  });

  test('folders and archives count what differs inside them', async () => {
    const { file, archive: archiveRow } = await compared([OLD, NEW]);
    const folder = renderRow(file('_Arcade')).element;
    const tally = within(folder).getByRole('img', { name: /^Inside:/ });
    expect(text(tally)).toBe('+1≠1');
    expect(tally.getAttribute('aria-label')).toBe('Inside: 1 only in Coin-OpCollection/Distribution-MiSTerFPGA (second), 1 different');
    expect(folder.classList.contains('tree-entry-diff')).toBe(false);

    const changed = renderRow(archiveRow('cheats')).element;
    expect(marksOf(changed).map(([mark]) => mark)).toEqual(['≠', '+1≠1', '−', '+']);
    expect(fieldsOf(changed)).toEqual([['MD5 HASH', '− zip-1', '+ zip-2']]);
    expect(renderRow(archiveRow('gone')).element.classList.contains('tree-entry-diff')).toBe(true);
  });

  test('on a phone a row that differs is its name and its mark, and its details say what differs', async () => {
    const { file } = await compared([OLD, NEW]);
    const closed = renderRow(file('changed.rbf'), { phone: true, tagsHidden: true });
    expect(text(closed.element.querySelector('h3'))).toBe('changed.rbf');
    expect(marksOf(closed.element)).toEqual([['≠', 'Different']]);
    expect(fieldsOf(closed.element)).toEqual([]);
    closed.unmount();

    const { element } = renderRow(file('changed.rbf'), { phone: true, detailsVisible: true });
    expect(fieldsOf(element)[0]).toEqual(['MD5 HASH', '− aaaa', '+ bbbb']);
  });

  test('three or four databases have a letter and a color each, and several together a stripe of each color', async () => {
    const files = (hash) => ({ files: { 'x.rbf': { hash, size: 1 }, 'cores/y.rbf': { hash: 'y', size: 1 }, ...(hash === '2' ? {} : { 'cores/z.rbf': { hash: 'z', size: 1 } }) } });
    const { file } = await compared([database('a', files('1')), database('b', files('2')), database('c', files('1')), database('d')]);
    const { element } = renderRow(file('x.rbf'));
    expect(marksOf(element)[0]).toEqual(['ABC', 'Only in a, b and c']);
    // A stripe of each one's color, in their order.
    expect(sideOf(element)).toMatch(/^linear-gradient\(90deg, /);
    expect(sideOf(element).match(/--side-\w/g)).toEqual(['--side-a', '--side-b', '--side-c']);
    // One of them does not have it, and the others not alike.
    expect(fieldsOf(element)).toEqual([['MD5 HASH', 'AC 1', 'B 2']]);
    // A letter and a count do not run together.
    expect([...renderRow(file('cores')).element.querySelectorAll('.diff-count')].map(text)).toEqual(['AC 1', 'ABC 1']);
  });
});

test('the part of a value that changed stands out in a URL, a path and any other long value', () => {
  const groupOf = createSideGroups(describeSides(['old', 'new']));
  const differing = (label, kind, values) => ({ label, minor: false, versions: values.map((value, index) => ({ group: groupOf(1 << index), field: { label, value, kind } })) });
  const { container } = render(
    <MetadataList fields={[differing('URL', 'url', ['https://e.com/v1/a.zip', 'https://e.com/v2/a.zip']), differing('Name', 'code', ['Mario.nes', 'mario.nes']), differing('Size', undefined, ['1 B', '2 B'])]} />,
  );
  expect([...container.querySelectorAll('a .diff-changed-part')].map(text)).toEqual(['v1', 'v2']);
  expect([...container.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual(['https://e.com/v1/a.zip', 'https://e.com/v2/a.zip']);
  expect([...container.querySelectorAll('code .diff-changed-part')].map(text)).toEqual(['Mario', 'mario']);
  // Of a short one, all of it changed.
  expect(fieldsOf(container).at(-1)).toEqual(['Size', '− 1 B', '+ 2 B']);
  expect(container.querySelectorAll('.diff-changed-part')).toHaveLength(4);
});

test('fields that do not differ show as they always did', () => {
  const { container } = render(<MetadataList fields={[{ label: 'Size', value: '1 B' }, { label: 'URL', value: 'https://example.com/a', kind: 'url' }]} />);
  expect(container.querySelector('.diff-versions')).toBeNull();
  expect(fieldsOf(container)).toEqual([['Size', '1 B'], ['URL', 'https://example.com/a']]);
  expect(screen.getByRole('link', { name: 'https://example.com/a' }).getAttribute('href')).toBe('https://example.com/a');
});

test('issues that only some of the compared databases have are marked as theirs', async () => {
  const outside = { '../outside.txt': { hash: 'a', size: 1 } };
  const { comparison } = await compared([database('old', { files: outside }), database('new', { files: { ...outside, '/absolute.txt': { hash: 'b', size: 1 } } })]);
  render(<IssuesSection issues={comparison.issues} />);
  const issue = (context) => screen.getAllByRole('listitem').find((item) => text(item.querySelector('strong')) === context);
  expect(marksOf(issue('/absolute.txt'))).toEqual([['+', 'Only in new']]);
  // Nothing around it holds its color.
  expect(sideOf(issue('/absolute.txt').querySelector('.diff-mark'))).toBe('var(--side-b)');
  expect(issue('../outside.txt').querySelector('.diff-mark')).toBeNull();
});

test('without issues to list, the section can say why', () => {
  const { unmount } = render(<IssuesSection issues={[]} />);
  expect(screen.getByText('No schema or path issues were detected by the browser-side inspector.')).toBeTruthy();
  unmount();
  render(<IssuesSection issues={[]} emptyMessage="The compared databases have the same issues and warnings." />);
  expect(screen.getByText('The compared databases have the same issues and warnings.')).toBeTruthy();
});

describe('the overview of a comparison', () => {
  async function renderOverview(databases, props = {}) {
    const { databases: loaded, comparison } = await compared(databases);
    const handlers = { onDetailedChange: vi.fn(), onShowChange: vi.fn(), onRemove: vi.fn(), onClear: vi.fn() };
    render(<ComparisonOverview databases={loaded} comparison={comparison} detailed={false} show="differences" {...handlers} {...props} />);
    return { ...handlers, user: userEvent.setup() };
  }
  const cards = () => screen.getAllByRole('article');
  const tableRows = () => screen.getAllByRole('row').slice(1).map((row) => [text(row.querySelector('th')), ...within(row).getAllByRole('cell').map(text)]);

  test('shows a card per database in its color, with what is not the same in the other marked', async () => {
    const fromUrl = async (json, url) => {
      const inspection = await inspect(json);
      return { ...inspection, source: { ...inspection.source, sourceKind: 'url', sourceLabel: url, requestedUrl: url } };
    };
    await renderOverview([
      await fromUrl(OLD, 'https://raw.githubusercontent.com/owner/repo/main/db.json'),
      await fromUrl({ ...NEW, timestamp: 1720000000 }, 'https://example.com/db.json'),
    ]);

    expect(screen.getByRole('heading', { name: '2 compared databases' })).toBeTruthy();
    expect(cards().map((card) => text(card.querySelector('h3')))).toEqual([
      'Coin-OpCollection/Distribution-MiSTerFPGA (first)',
      'Coin-OpCollection/Distribution-MiSTerFPGA (second)',
    ]);
    expect(cards().map(sideOf)).toEqual(['var(--side-a)', 'var(--side-b)']);
    // A long db_id can break after _ and /, and so can its repository.
    expect(cards()[0].querySelector('h3 wbr')).toBeTruthy();
    const repository = within(cards()[0]).getByRole('link', { name: 'owner/repo' });
    expect([repository.getAttribute('href'), repository.querySelectorAll('wbr').length]).toEqual(['https://github.com/owner/repo', 1]);
    const marked = cards().map((card) => fieldsOf(card).filter(([, value]) => /^[−+] /.test(value)).map(([label]) => label));
    expect(marked).toEqual([['Timestamp', 'Counts', 'Size'], ['Timestamp', 'Counts', 'Size']]);
    expect(fieldsOf(cards()[0])[0]).toEqual(['Version', 'v1']);
  });

  test('counts what only each of them has, what they both have but not alike, and what is the same', async () => {
    await renderOverview([OLD, NEW]);
    expect(screen.getAllByRole('columnheader').map(text)).toEqual(['Files', 'Folders', 'Archives']);
    expect(tableRows()).toEqual([
      ['−Only in Coin-OpCollection/Distribution-MiSTerFPGA (first)', '2', '4', '1'],
      ['+Only in Coin-OpCollection/Distribution-MiSTerFPGA (second)', '2', '0', '0'],
      ['≠In both, but different', '2', '0', '1'],
      ['The same in both', '1', '3', '0'],
    ]);
    // Every part of the table says its role, for the browsers that forget it once a phone's CSS lays it out.
    const table = screen.getByRole('table');
    expect([table, ...table.querySelectorAll('thead, tbody, tr, th, td')].filter((part) => !part.hasAttribute('role'))).toEqual([]);
    expect(screen.getAllByRole('rowheader')).toHaveLength(4);
    // Each database's line is in its color.
    expect(screen.getAllByRole('row').slice(1).map((row) => [row.className, sideOf(row)])).toEqual([
      ['comparison-row-group', 'var(--side-a)'],
      ['comparison-row-group', 'var(--side-b)'],
      ['', ''],
      ['', ''],
    ]);
  });

  test('its cards show every option with Detailed, and without it only those that differ', async () => {
    const options = () => fieldsOf(cards()[0]).map(([label]) => label).slice(5);
    await renderOverview([OLD, { ...NEW, default_options: { filter: '!cheats' } }]);
    expect(options()).toEqual(['Default filter']);
    cleanup();
    await renderOverview([OLD, NEW], { detailed: true });
    expect(options()).toEqual(['Linux', 'base_files_url', 'Default filter', 'Imported db_files', 'Tag dictionary']);
  });

  test('the Linux the databases install shows on their cards, and a comparison with nothing to count says what else differs', async () => {
    const linux = (version, hash) => ({ linux: { version, hash, size: 1, url: 'https://example.com/linux.7z' } });
    const linuxOf = () => cards().map((card) => fieldsOf(card).find(([label]) => label === 'Linux')?.[1]);
    await renderOverview([{ ...OLD, ...linux('261203', 'aa') }, { ...OLD, ...linux('261203', 'aa') }]);
    expect(linuxOf()).toEqual(['261203 · aa', '261203 · aa']);
    expect(screen.getByText('Nothing differs between these databases.')).toBeTruthy();
    cleanup();

    await renderOverview([{ ...OLD, ...linux('261203', 'aa') }, { ...OLD, ...linux('250402', 'bb') }]);
    expect(linuxOf()).toEqual(['− 261203 · aa', '+ 250402 · bb']);
    expect(screen.getByText('The files, folders and archives are the same. What differs: Linux.')).toBeTruthy();
    cleanup();

    // Differences that are counted need no words.
    await renderOverview([OLD, { ...NEW, ...linux('261203', 'aa') }]);
    expect(linuxOf()).toEqual(['− None', '+ 261203 · aa']);
    expect(document.querySelector('.comparison-verdict')).toBeNull();
  });

  test('counts each group of three or four databases that has something of its own', async () => {
    const files = (...names) => ({ files: Object.fromEntries(names.map((name) => [name, { hash: name, size: 1 }])) });
    const folders = { folders: { shared: {} } };
    await renderOverview([database('a', { ...files('all'), ...folders }), database('b', { ...files('all', 'bc'), ...folders }), database('c', files('all', 'bc', 'only c'))]);
    expect(screen.getByRole('heading', { name: '3 compared databases' })).toBeTruthy();
    // Each database has its line, even with nothing of its own; then the groups of two, in their order.
    expect(tableRows().map(([label, fileCount, folderCount]) => [label, fileCount, folderCount])).toEqual([
      ['AOnly in a', '0', '0'],
      ['BOnly in b', '0', '0'],
      ['COnly in c', '1', '0'],
      ['ABOnly in a and b', '0', '1'],
      ['BCOnly in b and c', '1', '0'],
      ['≠In all, but different', '0', '0'],
      ['The same in all', '1', '0'],
    ]);
  });

  test('its buttons do what they say, and only those it is given show', async () => {
    const optional = { onAdd: vi.fn(), onSwap: vi.fn(), onCombine: vi.fn() };
    const { user, onDetailedChange, onRemove, onClear } = await renderOverview([OLD, NEW], optional);
    const press = (name) => user.click(screen.getByRole('button', { name }));

    await press('Add database');
    await press('Swap');
    await press('Combine');
    expect([optional.onAdd, optional.onSwap, optional.onCombine].map((handler) => handler.mock.calls.length)).toEqual([1, 1, 1]);
    await press('Remove Coin-OpCollection/Distribution-MiSTerFPGA (second)');
    expect(onRemove.mock.calls).toEqual([[1]]);
    await press('Clear databases');
    expect(onClear).toHaveBeenCalledTimes(1);
    await press('Detailed toggle');
    expect(onDetailedChange.mock.calls).toEqual([[true]]);
  });

  test('chooses what the page shows of the databases: a button for each, with the one it shows lit, and what it means in its tooltip', async () => {
    const choices = () => within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button');
    const lit = () => choices().filter((button) => button.classList.contains('active')).map(text);
    const pressed = () => choices().filter((button) => button.getAttribute('aria-pressed') === 'true').map(text);
    const { user, onShowChange } = await renderOverview([OLD, NEW]);
    expect([lit(), pressed()]).toEqual([['Differences'], ['Differences']]);
    expect(choices().map((button) => [text(button), button.title])).toEqual([
      ['Differences', 'Only what differs'],
      ['Modified', 'Only what both databases have, but different'],
      ['Same', 'Only what is the same in both databases'],
      ['All', 'Everything, the same or not'],
    ]);
    for (const button of choices()) {
      await user.click(button);
    }
    expect(onShowChange.mock.calls).toEqual([['differences'], ['modified'], ['same'], ['all']]);
    expect(screen.queryByRole('group', { name: 'Modified' })).toBeNull();
    cleanup();

    // Of more than two, some can have what others do not.
    await renderOverview([OLD, NEW, NEW], { show: 'same' });
    expect([lit(), pressed()]).toEqual([['Same'], ['Same']]);
    expect(choices().slice(1, 3).map((button) => button.title)).toEqual(['Only what several databases have, but different', 'Only what is the same in all the databases']);
  });

  test('with what is modified on view, chooses which of it: everything, only its files, or only its folders', async () => {
    const choices = (name) => within(screen.getByRole('group', { name })).getAllByRole('button');
    const pressed = (name) => choices(name).filter((button) => button.getAttribute('aria-pressed') === 'true').map(text);
    for (const [show, which] of [['modified', 'Everything'], ['modified-files', 'Files'], ['modified-folders', 'Folders']]) {
      const { user, onShowChange } = await renderOverview([OLD, NEW], { show });
      expect([pressed('Show'), pressed('Modified')], show).toEqual([['Modified'], [which]]);
      for (const button of choices('Modified')) {
        await user.click(button);
      }
      expect(onShowChange.mock.calls).toEqual([['modified'], ['modified-files'], ['modified-folders']]);
      cleanup();
    }

    await renderOverview([OLD, NEW], { show: 'modified' });
    expect(choices('Modified').map((button) => [text(button), button.title])).toEqual([
      ['Everything', 'Files, folders and archives'],
      ['Files', 'Only files, in the folders and archives that hold them'],
      ['Folders', 'Only folders, in the folders and archives that hold them'],
    ]);
    cleanup();
    for (const show of ['same', 'all']) {
      await renderOverview([OLD, NEW], { show });
      expect([pressed('Show').length, screen.queryByRole('group', { name: 'Modified' })], show).toEqual([1, null]);
      cleanup();
    }
  });

  test('has no Add, Swap or Combine when they do not apply', async () => {
    await renderOverview([OLD, NEW]);
    for (const name of ['Add database', 'Swap', 'Combine']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
  });
});
