import { describe, expect, test, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { strToU8 } from 'fflate';

import CatalogPickerModal from '../../src/components/modals/CatalogPickerModal.jsx';
import SourcePickerModal from '../../src/components/modals/SourcePickerModal.jsx';
import { loadDatabaseSourceBytes } from '../../src/lib/database.js';
import { UPDATE_ALL_DEFAULT_DATABASES, buildListChoice, buildUploadChoice } from '../../src/lib/selection.js';
import { hashContent, offerStagedUploads, readUploadSource } from '../../src/lib/uploads.js';
import { text } from './support.js';

const defaultUrl = (dbId) => UPDATE_ALL_DEFAULT_DATABASES.find((database) => database.dbId === dbId).dbUrl;
const catalogEntry = (dbId, title, dbUrl, extra = {}) => ({ key: `url:${dbUrl}`, dbId, title, dbUrl, ...extra });

// The catalog as Update All lists it: Edge Linux comes before the pinned Main Distribution.
const UPDATE_ALL = catalogEntry('update_all_mister', 'Update All files', defaultUrl('update_all_mister'));
const EDGE = catalogEntry('distribution_mister', 'Main Distribution: MiSTer-devel (Edge Linux)', 'https://example.com/edge/db.json.zip');
const PINNED = catalogEntry('distribution_mister', 'Main Distribution: MiSTer-devel', defaultUrl('distribution_mister'));
const JTCORES = catalogEntry('jtcores', 'JTCORES for MiSTer', defaultUrl('jtcores'));
const ARCADE = catalogEntry('arcade_roms_db', 'Arcade ROMs Database', 'https://example.com/arcade.json');
const COIN_OP = catalogEntry('Coin-OpCollection/Distribution-MiSTerFPGA', 'Coin-Op Collection', defaultUrl('Coin-OpCollection/Distribution-MiSTerFPGA'));
const EXTRA = catalogEntry('MultiDatabases/extra', 'Extra', 'https://example.com/extra/db.json', { dbIdApproximate: true });
const CATALOG = [UPDATE_ALL, EDGE, PINNED, JTCORES, ARCADE, COIN_OP, EXTRA];
const UPDATE_ALL_DEFAULTS = [
  'Update All files (update_all_mister)',
  'Main Distribution: MiSTer-devel (distribution_mister)',
  'JTCORES for MiSTer (jtcores)',
  'Coin-Op Collection (Coin-OpCollection/Distribution-MiSTerFPGA)',
];
const EDGE_NAME = 'Main Distribution: MiSTer-devel (Edge Linux) (distribution_mister)';

function renderCatalog({ options = CATALOG, loadedDatabases = [], compareNext = false, maxCompared = undefined } = {}) {
  const props = { onClose: vi.fn(), onOpenDatabases: vi.fn(), onCompareDatabases: vi.fn() };
  render(<CatalogPickerModal options={options} status="ready" error="" loadedDatabases={loadedDatabases} compareNext={compareNext} maxCompared={maxCompared} {...props} />);
  return { ...props, dialog: screen.getByRole('dialog', { name: 'Browse database catalog' }), user: userEvent.setup() };
}

const selectedNames = (dialog) =>
  within(dialog)
    .getAllByRole('checkbox')
    .filter((box) => box.checked && box.getAttribute('aria-label'))
    .map((box) => box.getAttribute('aria-label'));

describe('the catalog picker', () => {
  test('starts with nothing selected, selects the Update All defaults, and opens them after closing', async () => {
    const { dialog, user, onClose, onOpenDatabases } = renderCatalog();
    expect(text(dialog)).toContain('7 of 7 entries');
    expect(text(dialog.querySelector('.modal-selected'))).toContain('No databases selected.');
    expect(within(dialog).getByRole('button', { name: 'Open selected databases' }).disabled).toBe(true);

    await user.click(within(dialog).getByRole('button', { name: 'Select Update All defaults' }));
    expect(selectedNames(dialog)).toEqual(UPDATE_ALL_DEFAULTS);
    expect(text(dialog.querySelector('.modal-selected'))).toContain('4 databases');
    expect([...dialog.querySelectorAll('.selection-chips .db-chip')].map(text)).toEqual([
      'update_all_mister',
      'distribution_mister',
      'jtcores',
      'Coin-OpCollection/Distribution-MiSTerFPGA',
    ]);

    await user.click(within(dialog).getByRole('button', { name: 'Open 4 selected databases' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onOpenDatabases).toHaveBeenCalledTimes(1));
    expect(onOpenDatabases.mock.calls[0][0].map(({ dbId }) => dbId)).toEqual([
      'update_all_mister',
      'distribution_mister',
      'jtcores',
      'Coin-OpCollection/Distribution-MiSTerFPGA',
    ]);
  });

  test('asks before replacing a selected db_id, and Escape answers only that question', async () => {
    const { dialog, user } = renderCatalog();
    // The page closes its dialogs on Escape; the question must keep it from seeing that one.
    const pageEscape = vi.fn();
    window.addEventListener('keydown', pageEscape);
    try {
      await user.click(within(dialog).getByRole('button', { name: 'Select Update All defaults' }));
      const edge = within(dialog).getByRole('checkbox', { name: EDGE_NAME });

      await user.click(edge);
      const conflict = screen.getByRole('dialog', { name: 'Replace the selected database?' });
      expect(text(conflict)).toContain('Another selected database has the db_id distribution_mister.');
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog', { name: 'Replace the selected database?' })).toBeNull();
      expect(pageEscape).not.toHaveBeenCalled();
      expect(edge.checked).toBe(false);

      await user.click(edge);
      await user.click(within(screen.getByRole('dialog', { name: 'Replace the selected database?' })).getByRole('button', { name: 'Cancel' }));
      expect(edge.checked).toBe(false);
      expect(within(dialog).getByRole('checkbox', { name: UPDATE_ALL_DEFAULTS[1] }).checked).toBe(true);

      await user.click(edge);
      await user.click(within(screen.getByRole('dialog', { name: 'Replace the selected database?' })).getByRole('button', { name: 'Replace' }));
      expect(selectedNames(dialog)).toEqual([UPDATE_ALL_DEFAULTS[0], EDGE_NAME, UPDATE_ALL_DEFAULTS[2], UPDATE_ALL_DEFAULTS[3]]);
    } finally {
      window.removeEventListener('keydown', pageEscape);
    }
  });

  test('select all picks one database per db_id: the one chosen, else the Update All default', async () => {
    const { dialog, user } = renderCatalog();
    const all = [UPDATE_ALL_DEFAULTS[0], UPDATE_ALL_DEFAULTS[1], UPDATE_ALL_DEFAULTS[2], 'Arcade ROMs Database (arcade_roms_db)', UPDATE_ALL_DEFAULTS[3], 'Extra (MultiDatabases/extra)'];

    await user.click(within(dialog).getByRole('button', { name: 'Select all' }));
    expect(selectedNames(dialog)).toEqual(all);
    await user.click(within(dialog).getByRole('button', { name: 'Select none' }));
    expect(selectedNames(dialog)).toEqual([]);

    await user.click(within(dialog).getByRole('checkbox', { name: EDGE_NAME }));
    await user.click(within(dialog).getByRole('button', { name: 'Select all' }));
    expect(selectedNames(dialog)).toEqual([all[0], EDGE_NAME, ...all.slice(2)]);
  });

  test('Compare compares two selected databases with each other after closing, and says so while it cannot', async () => {
    const { dialog, user, onClose, onOpenDatabases, onCompareDatabases } = renderCatalog();
    const compare = within(dialog).getByRole('button', { name: 'Compare' });
    await user.click(within(dialog).getByRole('checkbox', { name: EDGE_NAME }));
    expect([compare.disabled, compare.title]).toEqual([true, 'Select two databases to compare them.']);
    await user.click(within(dialog).getByRole('checkbox', { name: UPDATE_ALL_DEFAULTS[2] }));
    expect([compare.disabled, compare.title]).toEqual([false, '']);

    await user.click(compare);
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onCompareDatabases).toHaveBeenCalledTimes(1));
    expect(onCompareDatabases.mock.calls[0][0].map(({ dbUrl }) => dbUrl)).toEqual([EDGE.dbUrl, JTCORES.dbUrl]);
    expect(onOpenDatabases).not.toHaveBeenCalled();
  });

  test('two databases that share a db_id cannot be selected together, but can be compared', async () => {
    const { dialog, user, onClose, onCompareDatabases } = renderCatalog();
    await user.click(within(dialog).getByRole('checkbox', { name: UPDATE_ALL_DEFAULTS[1] }));
    await user.click(within(dialog).getByRole('checkbox', { name: EDGE_NAME }));
    const conflict = screen.getByRole('dialog', { name: 'Replace the selected database?' });
    expect(text(conflict)).toContain('Databases that share a db_id cannot be combined, so only one of them can be selected. Compare the two to see what differs between them.');
    await user.click(within(conflict).getByRole('button', { name: 'Compare the two' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onCompareDatabases).toHaveBeenCalledTimes(1));
    // The selected one first.
    expect(onCompareDatabases.mock.calls[0][0].map(({ dbUrl }) => dbUrl)).toEqual([PINNED.dbUrl, EDGE.dbUrl]);
  });

  test('two versions of a database that wait for one to be compared with are told apart', async () => {
    const version = (sourceLabel) => ({ inspection: { overview: { dbId: 'jtcores' }, source: { sourceKind: 'url', sourceLabel } } });
    const { dialog, user } = renderCatalog({ loadedDatabases: [version('https://example.com/1'), version('https://example.com/2')], compareNext: true, maxCompared: 3 });
    expect(text(dialog)).toContain('What you select is compared with jtcores (first), jtcores (second).');
    // There is room for a third.
    await user.click(within(dialog).getByRole('checkbox', { name: UPDATE_ALL_DEFAULTS[1] }));
    expect(within(dialog).getByRole('button', { name: 'Compare selected database' }).disabled).toBe(false);
  });

  test('while choosing what to compare the loaded database with, says so, and its only button compares them', async () => {
    const loaded = { inspection: { overview: { dbId: 'jtcores' }, source: { sourceKind: 'url', sourceLabel: JTCORES.dbUrl } } };
    const { dialog, user, onOpenDatabases, onCompareDatabases } = renderCatalog({ loadedDatabases: [loaded], compareNext: true });
    expect(text(dialog)).toContain('What you select is compared with jtcores.');
    expect(within(dialog).queryByRole('button', { name: 'Compare' })).toBeNull();
    const open = within(dialog).getByRole('button', { name: 'Compare selected database' });
    expect(open.disabled).toBe(true);

    await user.click(within(dialog).getByRole('checkbox', { name: UPDATE_ALL_DEFAULTS[1] }));
    // Another version of the selected one only replaces it: the comparison is with the loaded one.
    await user.click(within(dialog).getByRole('checkbox', { name: EDGE_NAME }));
    const conflict = screen.getByRole('dialog', { name: 'Replace the selected database?' });
    expect(within(conflict).queryByRole('button', { name: 'Compare the two' })).toBeNull();
    await user.click(within(conflict).getByRole('button', { name: 'Replace' }));
    await user.click(open);
    await waitFor(() => expect(onOpenDatabases).toHaveBeenCalledTimes(1));
    expect(onOpenDatabases.mock.calls[0][0].map(({ dbUrl }) => dbUrl)).toEqual([EDGE.dbUrl]);
    expect(onCompareDatabases).not.toHaveBeenCalled();
  });

  test('Close closes it without opening what is selected', async () => {
    const { dialog, user, onClose, onOpenDatabases } = renderCatalog();
    await user.click(within(dialog).getByRole('button', { name: 'Select Update All defaults' }));
    await user.click(within(dialog).getByRole('button', { name: 'Close', exact: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenDatabases).not.toHaveBeenCalled();
  });

  test('reviewing the selection lists only the databases selected, until all entries show again', async () => {
    const { dialog, user } = renderCatalog();
    await user.click(within(dialog).getByRole('button', { name: 'Select Update All defaults' }));
    const summary = dialog.querySelector('.modal-selected');
    await user.click(within(summary).getByRole('button', { name: 'Review selected' }));
    expect(text(dialog)).toContain('4 of 7 entries');
    expect(dialog.querySelectorAll('.catalog-option')).toHaveLength(4);
    await user.click(within(summary).getByRole('button', { name: 'Show all entries' }));
    expect(text(dialog)).toContain('7 of 7 entries');
  });

  test('marks loaded databases and approximate IDs, and counts the selection on its Open button', async () => {
    const { dialog, user } = renderCatalog({ loadedDatabases: [{ inspection: { source: { sourceLabel: ARCADE.dbUrl } } }] });
    const option = (title) => [...dialog.querySelectorAll('.catalog-option')].find((element) => text(element).includes(title));

    expect(text(option('Arcade ROMs Database'))).toContain('Loaded');
    expect(dialog.querySelectorAll('.catalog-loaded-badge')).toHaveLength(1);
    expect(text(option('Extra'))).toContain('MultiDatabases/extra');
    expect(text(option('Extra'))).toContain('Approximate ID');
    expect(text(option('Arcade ROMs Database'))).not.toContain('Approximate ID');
    expect(text(option('Extra').querySelector('[role="tooltip"]'))).toBe('The real database ID will be determined when the database is opened.');
    expect(text(dialog)).toContain('Entries marked “Approximate ID” use the folder from their database URL');

    await user.click(within(dialog).getByRole('checkbox', { name: 'Extra (MultiDatabases/extra)' }));
    expect(text(dialog.querySelector('.modal-selected'))).toContain('MultiDatabases/extra');
    expect(text(dialog.querySelector('.modal-selected'))).toContain('Approximate ID');
    expect(within(dialog).getByRole('button', { name: 'Open selected database' }).disabled).toBe(false);
  });

  test('searching narrows the list by db_id, title or URL', async () => {
    const { dialog, user } = renderCatalog();
    await user.type(within(dialog).getByLabelText('Search catalog'), 'jotego');
    await waitFor(() => expect(text(dialog)).toContain('1 of 7 entries'), { timeout: 2000 });
    expect(dialog.querySelectorAll('.catalog-option')).toHaveLength(1);
    expect(within(dialog).getByRole('checkbox', { name: 'JTCORES for MiSTer (jtcores)' })).toBeTruthy();
  });

  test('while searching, select all selects and unselects only the databases shown', async () => {
    const { dialog, user } = renderCatalog();
    const search = within(dialog).getByLabelText('Search catalog');
    const chips = () => [...dialog.querySelectorAll('.selection-chips .db-chip')].map(text);
    await user.click(within(dialog).getByRole('checkbox', { name: UPDATE_ALL_DEFAULTS[2] }));

    await user.type(search, 'distribution');
    await waitFor(() => expect(text(dialog)).toContain('3 of 7 entries'), { timeout: 2000 });
    await user.click(within(dialog).getByRole('button', { name: 'Select shown' }));
    expect(selectedNames(dialog)).toEqual([UPDATE_ALL_DEFAULTS[1], UPDATE_ALL_DEFAULTS[3]]);
    expect(chips()).toEqual(['distribution_mister', 'jtcores', 'Coin-OpCollection/Distribution-MiSTerFPGA']);
    await user.click(within(dialog).getByRole('button', { name: 'Unselect shown' }));
    expect(chips()).toEqual(['jtcores']);

    await user.type(search, ' nothing');
    await waitFor(() => expect(text(dialog)).toContain('0 of 7 entries'), { timeout: 2000 });
    expect(within(dialog).getByRole('button', { name: 'Select shown' }).disabled).toBe(true);

    await user.clear(search);
    await waitFor(() => expect(text(dialog)).toContain('7 of 7 entries'), { timeout: 2000 });
    expect(within(dialog).getByRole('button', { name: 'Select all' }).disabled).toBe(false);
  });

  test('with many selected, names ten and counts the rest, and reviewing lists only them', async () => {
    const many = Array.from({ length: 12 }, (_, index) => catalogEntry(`db_${index}`, `Database ${index}`, `https://example.com/db_${index}.json`));
    const twin = catalogEntry('db_0', 'Database 0 fork', 'https://example.com/fork.json');
    const { dialog, user } = renderCatalog({ options: [...many, twin] });

    await user.click(within(dialog).getByRole('button', { name: 'Select all' }));
    const summary = dialog.querySelector('.modal-selected');
    expect(text(summary)).toContain('12 databases');
    expect(summary.querySelectorAll('.selection-chips .db-chip')).toHaveLength(10);

    await user.click(within(summary).getByRole('button', { name: '+2 more' }));
    expect(text(dialog)).toContain('12 of 13 entries');
    expect(dialog.querySelectorAll('.catalog-option')).toHaveLength(12);
    await user.click(within(dialog).getByRole('checkbox', { name: 'Database 0 (db_0)' }));
    expect(dialog.querySelectorAll('.catalog-option')).toHaveLength(12);
    expect(text(summary)).toContain('11 databases');

    await user.click(within(summary).getByRole('button', { name: 'Show all entries' }));
    expect(text(dialog)).toContain('13 of 13 entries');
    expect(within(summary).getByRole('button', { name: 'Review selected' })).toBeTruthy();
  });
});

describe('the picker of a database list', () => {
  async function listChoice(ini) {
    return buildListChoice(await loadDatabaseSourceBytes(strToU8(ini), 'downloader.ini'));
  }

  test('starts with all its databases selected and its [mister] filter applied, which can be unchecked', async () => {
    const choice = await listChoice('[mister]\nfilter=arcade\n\n[jtcores]\ndb_url=https://example.com/jt.json\nfilter=[mister] console\n\n[arcade_roms_db]\ndb_url=https://example.com/arcade.json\n');
    const onOpenDatabases = vi.fn();
    render(<SourcePickerModal choice={choice} loadedDatabases={[]} onClose={() => {}} onOpenDatabases={onOpenDatabases} />);
    const dialog = screen.getByRole('dialog', { name: 'Choose databases from this list' });
    const user = userEvent.setup();

    const mister = within(dialog).getByLabelText(/^Apply the \[mister\] filter/);
    expect(mister.checked).toBe(true);
    expect(text(dialog.querySelector('.mister-option code'))).toBe('arcade');
    expect(text(dialog.querySelector('.catalog-option'))).toContain('Own filter: [mister] console');
    expect(selectedNames(dialog)).toEqual(['jtcores', 'arcade_roms_db']);

    await user.click(within(dialog).getByRole('button', { name: 'Open 2 selected databases' }));
    await waitFor(() => expect(onOpenDatabases).toHaveBeenCalledTimes(1));
    expect(onOpenDatabases.mock.calls[0][1]).toEqual({ misterFilter: 'arcade' });

    await user.click(mister);
    await user.click(within(dialog).getByRole('button', { name: 'Open 2 selected databases' }));
    await waitFor(() => expect(onOpenDatabases).toHaveBeenCalledTimes(2));
    expect(onOpenDatabases.mock.calls[1][1]).toEqual({ misterFilter: null });
  });
});

describe('the picker of uploaded files', () => {
  const file = (path, content) => ({ file: new File([typeof content === 'string' ? content : JSON.stringify(content)], path.split('/').at(-1)), path });
  const database = (dbId) => ({ db_id: dbId, v: 1, timestamp: 1, files: {}, folders: {} });
  // The choice the Upload card's Open offers for these files, each an item of its own.
  const uploadChoice = async (files) => {
    const items = [];
    for (const [id, { file: chosen, path }] of files.entries()) {
      items.push({ id, result: await readUploadSource({ kind: 'file', name: path, file: chosen }) });
    }
    return buildUploadChoice(offerStagedUploads(items));
  };

  test('names each database by where it came from', async () => {
    const choice = await uploadChoice([file('a.json', database('alpha')), file('b.json', database('beta'))]);
    render(<SourcePickerModal choice={choice} loadedDatabases={[]} onClose={() => {}} onOpenDatabases={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: 'Choose databases from your files' });

    expect(text(dialog.querySelector('.catalog-option'))).toContain('From a.json');
    expect(selectedNames(dialog)).toEqual(['alpha (a.json)', 'beta (b.json)']);
  });

  test('compares two of them with each other, with the [mister] filter chosen', async () => {
    const choice = await uploadChoice([
      file('a.json', database('alpha')),
      file('list.ini', '[mister]\nfilter=arcade\n\n[gamma]\ndb_url=https://example.com/gamma.json\n'),
    ]);
    const onCompareDatabases = vi.fn();
    render(<SourcePickerModal choice={choice} loadedDatabases={[]} onClose={() => {}} onOpenDatabases={() => {}} onCompareDatabases={onCompareDatabases} />);
    const dialog = screen.getByRole('dialog', { name: 'Choose databases from your files' });
    await userEvent.setup().click(within(dialog).getByRole('button', { name: 'Compare' }));
    await waitFor(() => expect(onCompareDatabases).toHaveBeenCalledTimes(1));
    const [entries, options] = onCompareDatabases.mock.calls[0];
    expect([entries.map(({ dbId }) => dbId), options]).toEqual([['alpha', 'gamma'], { misterFilter: 'arcade' }]);
  });

  test('says what its databases are compared with, while there is room for them', async () => {
    const choice = await uploadChoice([file('a.json', database('alpha')), file('b.json', database('beta'))]);
    const loaded = { inspection: { overview: { dbId: 'gamma' }, source: { sourceKind: 'url', sourceLabel: 'https://example.com/gamma.json' } } };
    const open = (maxCompared) => {
      cleanup();
      render(<SourcePickerModal choice={choice} loadedDatabases={[loaded]} compareNext maxCompared={maxCompared} onClose={() => {}} onOpenDatabases={() => {}} onCompareDatabases={() => {}} />);
      const dialog = screen.getByRole('dialog', { name: 'Choose databases from your files' });
      expect(text(dialog)).toContain('What you select is compared with gamma.');
      return within(dialog).getByRole('button', { name: 'Compare 2 selected databases' }).disabled;
    };
    expect([open(2), open(3)]).toEqual([true, false]);
  });

  test('marks the files whose content is loaded, and Close closes it', async () => {
    const choice = await uploadChoice([file('a.json', database('alpha')), file('fork.json', database('alpha_fork'))]);
    const loaded = { inspection: { source: { sourceKind: 'upload', sourceLabel: 'old.json', contentHash: await hashContent(strToU8(JSON.stringify(database('alpha')))) } } };
    const onClose = vi.fn();
    render(<SourcePickerModal choice={choice} loadedDatabases={[loaded]} onClose={onClose} onOpenDatabases={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: 'Choose databases from your files' });
    const option = (name) => [...dialog.querySelectorAll('.catalog-option')].find((element) => text(element).includes(name));

    expect(dialog.querySelectorAll('.catalog-loaded-badge')).toHaveLength(1);
    expect(text(option('From a.json'))).toContain('Loaded');
    expect(text(option('From fork.json'))).not.toContain('Loaded');
    await userEvent.setup().click(within(dialog).getByRole('button', { name: 'Close', exact: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('names the list whose [mister] filter it offers', async () => {
    const choice = await uploadChoice([
      file('a.json', database('alpha')),
      file('list.ini', '[mister]\nfilter=arcade\n\n[gamma]\ndb_url=https://example.com/gamma.json\n'),
    ]);
    render(<SourcePickerModal choice={choice} loadedDatabases={[]} onClose={() => {}} onOpenDatabases={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: 'Choose databases from your files' });

    expect(within(dialog).getByLabelText(/^Apply the \[mister\] filter/).checked).toBe(true);
    expect(text(dialog.querySelector('.mister-option'))).toContain('From list.ini');
  });

  test('lets one of several [mister] filters, or none, apply', async () => {
    const choice = await uploadChoice([
      file('lists/a/downloader.ini', '[mister]\nfilter=arcade\n\n[gamma]\ndb_url=https://example.com/gamma.json\n'),
      file('lists/b/other.ini', '[mister]\nfilter=console\n\n[alpha_list]\ndb_url=https://example.com/alpha.json\n'),
    ]);
    const onOpenDatabases = vi.fn();
    render(<SourcePickerModal choice={choice} loadedDatabases={[]} onClose={() => {}} onOpenDatabases={onOpenDatabases} />);
    const dialog = screen.getByRole('dialog', { name: 'Choose databases from your files' });
    const user = userEvent.setup();

    const choices = within(within(dialog).getByRole('group', { name: '[mister] sections' })).getAllByRole('radio');
    expect(choices).toHaveLength(3);
    expect(choices[0].checked).toBe(true);
    expect(text(dialog.querySelector('.mister-option'))).toContain('From lists/a/downloader.ini');

    await user.click(choices[1]);
    await user.click(within(dialog).getByRole('button', { name: 'Open 2 selected databases' }));
    await waitFor(() => expect(onOpenDatabases).toHaveBeenCalledTimes(1));
    expect(onOpenDatabases.mock.calls[0][1]).toEqual({ misterFilter: 'console' });
  });
});
