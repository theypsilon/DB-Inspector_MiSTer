import { StrictMode, useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import CompareModal from '../../src/components/modals/CompareModal.jsx';
import { entry, inspect, text } from './support.js';

const LONG = 'Coin-OpCollection/Distribution-MiSTerFPGA';
const CATALOG = [entry('alpha', { title: 'Alpha files' }), entry('beta', { title: 'Beta files' }), entry(LONG, { title: 'Coin-Op', dbIdApproximate: true })];

let ids = 0;
// A place's database, chosen by URL, or being read when `read` is false.
async function item(dbId, { url = `https://example.com/${dbId}.json`, read = true } = {}) {
  ids += 1;
  const inspection = { ...(await inspect({ db_id: dbId, v: 1, timestamp: 1, files: {}, folders: {} })), source: { sourceKind: 'url', sourceLabel: url, sourceUrl: url } };
  return { id: ids, label: url, entry: { dbUrl: url }, database: read ? { inspection, filterDefaults: {} } : null };
}

// The dialog as the page shows it, over the button that opens it. `show` changes what it has.
function openDialog(state = {}, { catalog = {} } = {}) {
  const handlers = Object.fromEntries(
    ['onToggleEntry', 'onAddUrl', 'onAddFiles', 'onAddDrop', 'onShowCatalog', 'onRemove', 'onCompare', 'onClose'].map((name) => [name, vi.fn()]),
  );
  const tools = { show: null };
  function Page() {
    const [dialog, setDialog] = useState({ items: [], url: '', source: null, error: '', ...state });
    const [open, setOpen] = useState(false);
    tools.show = (changes) => setDialog((current) => ({ ...current, ...changes }));
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Open</button>
        {open ? (
          <CompareModal
            dialog={dialog}
            catalog={{ options: CATALOG, status: 'ready', error: '', ...catalog }}
            {...handlers}
            onUrlChange={(url) => tools.show({ url })}
            onShowCatalog={() => tools.show({ source: null })}
            onRemove={(id) => {
              handlers.onRemove(id);
              setDialog((current) => ({ ...current, items: current.items.filter((other) => other.id !== id) }));
            }}
            onClose={() => setOpen(false)}
          />
        ) : null}
      </>
    );
  }
  render(<StrictMode><Page /></StrictMode>);
  const opener = screen.getByRole('button', { name: 'Open' });
  opener.focus();
  fireEvent.click(opener);
  const show = (changes) => act(() => tools.show(changes));
  return { ...handlers, show, opener, user: userEvent.setup(), dialog: screen.getByRole('dialog', { name: 'Compare databases' }) };
}

const places = (dialog) => within(within(dialog).getByRole('list', { name: 'Databases to compare' })).getAllByRole('listitem');
const checked = (dialog) => within(dialog).getAllByRole('checkbox').filter((box) => box.checked).map((box) => box.getAttribute('aria-label'));

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('the Compare dialog', () => {
  test('shows a place for each database, in the color it gets, and compares once there are two', async () => {
    const { dialog, user, onCompare, show } = openDialog();
    expect(places(dialog).map(text)).toEqual(['−Choose a database', '+Choose a database']);
    const compare = within(dialog).getByRole('button', { name: 'Compare' });
    expect(text(within(dialog).getByRole('status'))).toBe('Choose two to four databases.');
    expect(compare.disabled).toBe(true);

    const old = await item('alpha', { url: 'https://example.com/old.json' });
    show({ items: [old, await item('alpha', { url: 'https://example.com/new.json', read: false })] });
    expect(places(dialog).map(text)).toEqual(['−alphahttps://example.com/old.json', '+Reading https://example.com/new.json…', 'Add another']);
    expect(text(within(dialog).getByRole('status'))).toBe('Reading 1 database…');
    expect(compare.disabled).toBe(true);
    // The whole of an address cut short on a phone is in its tooltip.
    expect(dialog.querySelector('.compare-place-from').title).toBe('https://example.com/old.json');

    show({ items: [old, await item('alpha', { url: 'https://example.com/new.json' })] });
    expect(places(dialog).map(text)).toEqual(['−alpha (first)https://example.com/old.json', '+alpha (second)https://example.com/new.json', 'Add another']);
    // The place for one more has no color until it is taken.
    expect(places(dialog).map((place) => place.style.getPropertyValue('--diff'))).toEqual(['var(--side-a)', 'var(--side-b)', '']);
    expect(text(within(dialog).getByRole('status'))).toBe('Ready to compare, or add another.');
    await user.click(compare);
    expect(onCompare).toHaveBeenCalledTimes(1);
  });

  test('has room for one more while more can be compared, with letters instead of signs', async () => {
    const items = [await item('alpha'), await item('beta'), await item('gamma')];
    const { dialog } = openDialog({ items });
    expect(places(dialog).map(text)).toEqual(['Aalphahttps://example.com/alpha.json', 'Bbetahttps://example.com/beta.json', 'Cgammahttps://example.com/gamma.json', 'Add another']);
    expect(text(within(dialog).getByRole('status'))).toBe('Ready to compare, or add another.');
    expect(within(dialog).getByRole('button', { name: 'Compare' }).disabled).toBe(false);
  });

  test('takes no more once every place is taken, until one is removed', async () => {
    const items = [await item('alpha'), await item('beta'), await item('gamma'), await item('delta')];
    const { dialog, user, onToggleEntry, onAddUrl, onAddDrop, onCompare } = openDialog({ items, url: 'https://example.com/new.json' });
    expect(places(dialog).map((place) => text(place).slice(0, 6))).toEqual(['Aalpha', 'Bbetah', 'Cgamma', 'Ddelta']);
    expect(text(within(dialog).getByRole('status'))).toBe('Ready to compare. Four is the most: remove one to add another.');

    // The chosen ones can still be taken out by their checkbox. The others cannot be checked.
    const boxes = () => within(dialog).getAllByRole('checkbox').map((box) => [box.getAttribute('aria-label'), box.checked, box.disabled]);
    expect(boxes()).toEqual([['Alpha files (alpha)', true, false], ['Beta files (beta)', true, false], [`Coin-Op (${LONG})`, false, true]]);
    expect([...dialog.querySelectorAll('.catalog-option')].map((option) => option.className)).toEqual([
      'catalog-option catalog-option-selected',
      'catalog-option catalog-option-selected',
      'catalog-option catalog-option-disabled',
    ]);
    await user.click(within(dialog).getByRole('checkbox', { name: `Coin-Op (${LONG})` }));
    expect(onToggleEntry).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('checkbox', { name: 'Beta files (beta)' }));
    expect(onToggleEntry.mock.calls).toEqual([[CATALOG[1]]]);

    // Nor does a URL, nor files; those dropped anyway are the page's to answer, not the browser's to open.
    const add = within(dialog).getByRole('button', { name: 'Add' });
    const files = within(dialog).getByRole('button', { name: 'Choose files, or drop them here' });
    expect([add.disabled, files.disabled]).toEqual([true, true]);
    await user.click(within(dialog).getByLabelText('URL'));
    await user.keyboard('{Enter}');
    expect(onAddUrl).not.toHaveBeenCalled();
    const overlay = document.querySelector('.modal-overlay');
    fireEvent.dragEnter(overlay, { dataTransfer: { types: ['Files'] } });
    expect(dialog.querySelector('.compare-files').classList.contains('dropzone-active')).toBe(false);
    expect(fireEvent.drop(overlay, { dataTransfer: { types: ['Files'], items: [], files: [new File(['{}'], 'a.json')] } })).toBe(false);
    expect(onAddDrop).toHaveBeenCalledTimes(1);

    await user.click(within(dialog).getByRole('button', { name: 'Remove gamma' }));
    expect(places(dialog).map((place) => text(place).slice(0, 6))).toEqual(['Aalpha', 'Bbetah', 'Cdelta', 'Add an']);
    expect(boxes().map(([, , disabled]) => disabled)).toEqual([false, false, false]);
    expect([add.disabled, files.disabled]).toEqual([false, false]);
    await user.click(within(dialog).getByRole('button', { name: 'Compare' }));
    expect(onCompare).toHaveBeenCalledTimes(1);
  });

  test('lists the catalog, with the chosen ones checked, and searches it at once', async () => {
    const { dialog, user, onToggleEntry } = openDialog({ items: [await item('alpha')] });
    expect(text(dialog)).toContain('3 of 3 entries');
    expect(checked(dialog)).toEqual(['Alpha files (alpha)']);
    expect(text(within(dialog).getByRole('group', { name: 'Catalog results' }))).toContain('Approximate ID');

    const search = within(dialog).getByRole('searchbox', { name: 'Catalog' });
    await user.type(search, ' BETA ');
    expect(text(dialog)).toContain('1 of 3 entries');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Beta files (beta)' }));
    expect(onToggleEntry.mock.calls).toEqual([[CATALOG[1]]]);
    await user.type(search, 'x');
    expect(text(dialog)).toContain('No entries match the current search.');
  });

  test('says while the catalog loads, or why it cannot be', () => {
    const { dialog: loading } = openDialog({}, { catalog: { options: [], status: 'loading' } });
    expect(text(loading)).toContain('Loading catalog entries.');
    expect(text(loading)).toContain('Catalog unavailable');
    cleanup();
    const { dialog } = openDialog({}, { catalog: { options: [], status: 'error', error: 'Could not load the database catalog.' } });
    expect(text(dialog.querySelector('.status.error'))).toBe('Could not load the database catalog.');
    // A list does not depend on it.
    cleanup();
    const source = { label: 'list.ini', entries: [entry('alpha')], misterFilter: null };
    expect(text(openDialog({ source }, { catalog: { options: [], status: 'loading' } }).dialog)).toContain('1 of 1 entries');
  });

  test('offers the databases of a list in place of the catalog, each with its own filter, until Back to the catalog', async () => {
    const entries = [entry('alpha', { key: '0:alpha', sectionFilter: '!beta' }), entry('gamma', { key: '1:gamma' })];
    const { dialog, user, onToggleEntry } = openDialog({ source: { label: 'https://example.com/downloader.ini', entries, misterFilter: null } });
    const search = within(dialog).getByRole('searchbox', { name: 'Databases in https://example.com/downloader.ini' });
    expect(text(dialog)).toContain('2 of 2 entries');
    const list = within(dialog).getByRole('group', { name: 'Databases to choose from' });
    expect(text(list)).toContain('Own filter: !beta');
    await user.click(within(list).getByRole('checkbox', { name: 'gamma' }));
    expect(onToggleEntry.mock.calls).toEqual([[entries[1]]]);

    // What was searched in the list does not hide the catalog's, whose search takes the focus.
    await user.type(search, 'gamma');
    await user.click(within(dialog).getByRole('button', { name: 'Back to the catalog' }));
    expect(text(dialog)).toContain('3 of 3 entries');
    expect(document.activeElement).toBe(within(dialog).getByRole('searchbox', { name: 'Catalog' }));
    expect(document.activeElement.value).toBe('');
  });

  test('adds the URL in its box, with its button or Enter, and says why one cannot be read', async () => {
    const { dialog, user, onAddUrl } = openDialog({ error: 'https://example.com/x.json: Request failed with 404 Not Found.' });
    expect(text(within(dialog).getByRole('alert'))).toBe('https://example.com/x.json: Request failed with 404 Not Found.');
    const box = within(dialog).getByLabelText('URL');
    await user.click(box);
    await user.paste('https://example.com/new.json');
    expect(box.value).toBe('https://example.com/new.json');
    await user.keyboard('{Enter}');
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(onAddUrl).toHaveBeenCalledTimes(2);
  });

  test('takes chosen files, and files dropped anywhere on it; text dropped in its boxes is theirs', async () => {
    const { dialog, user, onAddFiles, onAddDrop } = openDialog();
    const input = within(dialog).getByLabelText('Files to compare');
    const click = vi.spyOn(input, 'click');
    await user.click(within(dialog).getByRole('button', { name: 'Choose files, or drop them here' }));
    expect(click).toHaveBeenCalledTimes(1);
    const files = [new File(['{}'], 'a.json'), new File(['{}'], 'b.json')];
    await user.upload(input, files);
    expect(onAddFiles.mock.calls).toEqual([[files]]);
    // The same ones can be chosen again.
    expect(input.value).toBe('');

    const area = dialog.querySelector('.compare-files');
    const overlay = document.querySelector('.modal-overlay');
    fireEvent.dragEnter(overlay, { dataTransfer: { types: ['Files'] } });
    expect(area.classList.contains('dropzone-active')).toBe(true);
    expect(fireEvent.drop(overlay, { dataTransfer: { types: ['Files'], items: [], files } })).toBe(false);
    expect(area.classList.contains('dropzone-active')).toBe(false);
    expect(onAddDrop).toHaveBeenCalledTimes(1);
    expect(onAddDrop.mock.calls[0][0].files.map(({ name }) => name)).toEqual(['a.json', 'b.json']);

    // Not prevented: the browser puts the text in the box.
    expect(fireEvent.drop(within(dialog).getByLabelText('URL'), { dataTransfer: { types: ['text/plain'], items: [], files: [] } })).toBe(true);
    expect(onAddDrop).toHaveBeenCalledTimes(1);
  });

  test('has the focus on its search at first and after Remove, leaves it on what was checked, and gives it back to what opened it', async () => {
    const items = [await item(LONG), await item('beta')];
    const { dialog, user, opener, onRemove, show } = openDialog({ items });
    const search = within(dialog).getByRole('searchbox', { name: 'Catalog' });
    expect(document.activeElement).toBe(search);
    const checkbox = within(dialog).getByRole('checkbox', { name: 'Beta files (beta)' });
    await user.click(checkbox);
    show({ items: [...items] });
    expect(document.activeElement).toBe(checkbox);
    await user.click(within(dialog).getByRole('button', { name: `Remove ${LONG}` }));
    expect(onRemove.mock.calls).toEqual([[items[0].id]]);
    expect(places(dialog).map(text)).toEqual(['−betahttps://example.com/beta.json', '+Choose a database']);
    expect(document.activeElement).toBe(search);

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  test('its link opens it again with the databases that have a URL, whatever the page’s address says', async () => {
    window.history.replaceState(null, '', '/#compare&filter=arcade&at=issues');
    const { dialog, user } = openDialog({ items: [await item('alpha'), await item('beta', { read: false })] });
    await user.click(within(dialog).getByRole('button', { name: 'Copy link' }));
    expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/#db=https://example.com/alpha.json&compare&filter=arcade`);
  });
});
