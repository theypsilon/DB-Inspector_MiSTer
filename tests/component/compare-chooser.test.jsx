import { StrictMode, useState } from 'react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import ComparePanel from '../../src/components/ComparePanel.jsx';
import AddComparedModal from '../../src/components/modals/AddComparedModal.jsx';
import { NOTHING_COMPARED } from '../../src/model/compareTool.js';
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

// What Compare holds, changed by `show` and by what the chooser writes in it, with a spy for each action.
function holdCompare(state) {
  const tools = { show: null, compare: null };
  const names = ['toggleEntry', 'setUrl', 'addUrl', 'addFiles', 'addDrop', 'setSearch', 'showCatalog', 'removeItem', 'compareChosen', 'closeAdding'];
  const actions = Object.fromEntries(names.map((name) => [name, vi.fn()]));
  actions.setUrl.mockImplementation((url) => tools.show({ url }));
  actions.setSearch.mockImplementation((search) => tools.show({ search }));
  actions.showCatalog.mockImplementation(() => tools.show({ source: null, search: '' }));
  actions.removeItem.mockImplementation((id) => tools.show(({ items }) => ({ items: items.filter((other) => other.id !== id) })));
  function useCompare() {
    const [compare, setCompare] = useState({ ...NOTHING_COMPARED, ...state });
    tools.show = (changes) => setCompare((current) => ({ ...current, ...(typeof changes === 'function' ? changes(current) : changes) }));
    return compare;
  }
  return { actions, useCompare, show: (changes) => act(() => tools.show(changes)) };
}

// Compare's page while its databases are being chosen.
function openPanel(state = {}, { catalog = {} } = {}) {
  const { actions, useCompare, show } = holdCompare(state);
  function Page() {
    return <ComparePanel compare={useCompare()} catalog={{ options: CATALOG, status: 'ready', error: '', ...catalog }} actions={actions} />;
  }
  render(<StrictMode><Page /></StrictMode>);
  return { ...actions, show, user: userEvent.setup(), chooser: document.querySelector('.compare-panel') };
}

// The dialog that adds a database to a comparison, over the button that opens it.
function openDialog(state = {}) {
  const { actions, useCompare, show } = holdCompare(state);
  function Page() {
    const compare = useCompare();
    const [open, setOpen] = useState(false);
    actions.closeAdding.mockImplementation(() => setOpen(false));
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Open</button>
        {open ? <AddComparedModal compare={compare} catalog={{ options: CATALOG, status: 'ready', error: '' }} actions={actions} /> : null}
      </>
    );
  }
  render(<StrictMode><Page /></StrictMode>);
  const opener = screen.getByRole('button', { name: 'Open' });
  opener.focus();
  fireEvent.click(opener);
  return { ...actions, show, opener, user: userEvent.setup(), dialog: screen.getByRole('dialog', { name: 'Add a database' }) };
}

const places = (chooser) => within(within(chooser).getByRole('list', { name: 'Databases to compare' })).getAllByRole('listitem');
const checked = (chooser) => within(chooser).getAllByRole('checkbox').filter((box) => box.checked).map((box) => box.getAttribute('aria-label'));

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('choosing what to compare', () => {
  test('shows a place for each database, in the color it gets, and compares once there are two', async () => {
    const { chooser, user, compareChosen, show } = openPanel();
    expect(within(chooser).getByRole('heading', { name: 'Choose what to compare' })).toBeTruthy();
    expect(text(chooser)).toContain('See what differs between two to four databases, or versions of one');
    expect(places(chooser).map(text)).toEqual(['−Choose a database', '+Choose a database']);
    const compare = within(chooser).getByRole('button', { name: 'Compare' });
    expect(text(within(chooser).getByRole('status'))).toBe('Choose two to four databases.');
    expect(compare.disabled).toBe(true);

    const old = await item('alpha', { url: 'https://example.com/old.json' });
    show({ items: [old, await item('alpha', { url: 'https://example.com/new.json', read: false })] });
    expect(places(chooser).map(text)).toEqual(['−alphahttps://example.com/old.json', '+Reading https://example.com/new.json…', 'Add another']);
    expect(text(within(chooser).getByRole('status'))).toBe('Reading 1 database…');
    expect(compare.disabled).toBe(true);
    // The whole of an address cut short on a phone is in its tooltip.
    expect(chooser.querySelector('.compare-place-from').title).toBe('https://example.com/old.json');

    show({ items: [old, await item('alpha', { url: 'https://example.com/new.json' })] });
    expect(places(chooser).map(text)).toEqual(['−alpha (first)https://example.com/old.json', '+alpha (second)https://example.com/new.json', 'Add another']);
    // The place for one more has no color until it is taken.
    expect(places(chooser).map((place) => place.style.getPropertyValue('--diff'))).toEqual(['var(--side-a)', 'var(--side-b)', '']);
    expect(text(within(chooser).getByRole('status'))).toBe('Ready to compare, or add another.');
    await user.click(compare);
    expect(compareChosen).toHaveBeenCalledTimes(1);
  });

  test('has room for one more while more can be compared, with letters instead of signs', async () => {
    const items = [await item('alpha'), await item('beta'), await item('gamma')];
    const { chooser } = openPanel({ items });
    expect(places(chooser).map(text)).toEqual(['Aalphahttps://example.com/alpha.json', 'Bbetahttps://example.com/beta.json', 'Cgammahttps://example.com/gamma.json', 'Add another']);
    expect(text(within(chooser).getByRole('status'))).toBe('Ready to compare, or add another.');
    expect(within(chooser).getByRole('button', { name: 'Compare' }).disabled).toBe(false);
  });

  test('takes no more once every place is taken, until one is removed', async () => {
    const items = [await item('alpha'), await item('beta'), await item('gamma'), await item('delta')];
    const { chooser, user, toggleEntry, addUrl, addDrop, compareChosen } = openPanel({ items, url: 'https://example.com/new.json' });
    expect(places(chooser).map((place) => text(place).slice(0, 6))).toEqual(['Aalpha', 'Bbetah', 'Cgamma', 'Ddelta']);
    expect(text(within(chooser).getByRole('status'))).toBe('Ready to compare. Four is the most: remove one to add another.');

    // The chosen ones can still be taken out by their checkbox. The others cannot be checked.
    const boxes = () => within(chooser).getAllByRole('checkbox').map((box) => [box.getAttribute('aria-label'), box.checked, box.disabled]);
    expect(boxes()).toEqual([['Alpha files (alpha)', true, false], ['Beta files (beta)', true, false], [`Coin-Op (${LONG})`, false, true]]);
    expect([...chooser.querySelectorAll('.catalog-option')].map((option) => option.className)).toEqual([
      'catalog-option catalog-option-selected',
      'catalog-option catalog-option-selected',
      'catalog-option catalog-option-disabled',
    ]);
    await user.click(within(chooser).getByRole('checkbox', { name: `Coin-Op (${LONG})` }));
    expect(toggleEntry).not.toHaveBeenCalled();
    await user.click(within(chooser).getByRole('checkbox', { name: 'Beta files (beta)' }));
    expect(toggleEntry.mock.calls).toEqual([[CATALOG[1]]]);

    // Nor does a URL, nor files; those dropped anyway are the page's to answer, not the browser's to open.
    const add = within(chooser).getByRole('button', { name: 'Add' });
    const files = within(chooser).getByRole('button', { name: 'Choose files, or drop them here' });
    expect([add.disabled, files.disabled]).toEqual([true, true]);
    await user.click(within(chooser).getByLabelText('URL'));
    await user.keyboard('{Enter}');
    expect(addUrl).not.toHaveBeenCalled();
    fireEvent.dragEnter(chooser, { dataTransfer: { types: ['Files'] } });
    expect(chooser.querySelector('.compare-files').classList.contains('dropzone-active')).toBe(false);
    expect(fireEvent.drop(chooser, { dataTransfer: { types: ['Files'], items: [], files: [new File(['{}'], 'a.json')] } })).toBe(false);
    expect(addDrop).toHaveBeenCalledTimes(1);

    await user.click(within(chooser).getByRole('button', { name: 'Remove gamma' }));
    expect(places(chooser).map((place) => text(place).slice(0, 6))).toEqual(['Aalpha', 'Bbetah', 'Cdelta', 'Add an']);
    expect(boxes().map(([, , disabled]) => disabled)).toEqual([false, false, false]);
    expect([add.disabled, files.disabled]).toEqual([false, false]);
    await user.click(within(chooser).getByRole('button', { name: 'Compare' }));
    expect(compareChosen).toHaveBeenCalledTimes(1);
  });

  test('lists the catalog, with the chosen ones checked, and searches it at once', async () => {
    const { chooser, user, toggleEntry } = openPanel({ items: [await item('alpha')] });
    expect(text(chooser)).toContain('3 of 3 entries');
    expect(checked(chooser)).toEqual(['Alpha files (alpha)']);
    expect(text(within(chooser).getByRole('group', { name: 'Catalog results' }))).toContain('Approximate ID');

    const search = within(chooser).getByRole('searchbox', { name: 'Catalog' });
    await user.type(search, ' BETA ');
    expect(text(chooser)).toContain('1 of 3 entries');
    await user.click(within(chooser).getByRole('checkbox', { name: 'Beta files (beta)' }));
    expect(toggleEntry.mock.calls).toEqual([[CATALOG[1]]]);
    await user.type(search, 'x');
    expect(text(chooser)).toContain('No entries match the current search.');
  });

  test('says while the catalog loads, or why it cannot be', () => {
    const { chooser: loading } = openPanel({}, { catalog: { options: [], status: 'loading' } });
    expect(text(loading)).toContain('Loading catalog entries.');
    expect(text(loading)).toContain('Catalog unavailable');
    cleanup();
    const { chooser } = openPanel({}, { catalog: { options: [], status: 'error', error: 'Could not load the database catalog.' } });
    expect(text(chooser.querySelector('.status.error'))).toBe('Could not load the database catalog.');
    // A list does not depend on it.
    cleanup();
    const source = { label: 'list.ini', entries: [entry('alpha')], misterFilter: null };
    expect(text(openPanel({ source }, { catalog: { options: [], status: 'loading' } }).chooser)).toContain('1 of 1 entries');
  });

  test('offers the databases of a list in place of the catalog, each with its own filter, until Back to the catalog', async () => {
    const entries = [entry('alpha', { key: '0:alpha', sectionFilter: '!beta' }), entry('gamma', { key: '1:gamma' })];
    const { chooser, user, show, toggleEntry } = openPanel();
    within(chooser).getByRole('group', { name: 'Catalog results' }).scrollTop = 90;
    show({ source: { label: 'https://example.com/downloader.ini', entries, misterFilter: null } });
    const search = within(chooser).getByRole('searchbox', { name: 'Databases in https://example.com/downloader.ini' });
    expect(text(chooser)).toContain('2 of 2 entries');
    const list = within(chooser).getByRole('group', { name: 'Databases to choose from' });
    // From its top.
    expect(list.scrollTop).toBe(0);
    expect(text(list)).toContain('Own filter: !beta');
    await user.click(within(list).getByRole('checkbox', { name: 'gamma' }));
    expect(toggleEntry.mock.calls).toEqual([[entries[1]]]);

    // The catalog's search takes the focus of the button, which is gone.
    await user.type(search, 'gamma');
    expect(text(chooser)).toContain('1 of 2 entries');
    await user.click(within(chooser).getByRole('button', { name: 'Back to the catalog' }));
    expect(text(chooser)).toContain('3 of 3 entries');
    expect(document.activeElement).toBe(within(chooser).getByRole('searchbox', { name: 'Catalog' }));
    expect(document.activeElement.value).toBe('');
  });

  test('adds the URL in its box, with its button or Enter, and says why one cannot be read', async () => {
    const { chooser, user, addUrl } = openPanel({ error: 'https://example.com/x.json: Request failed with 404 Not Found.' });
    expect(text(within(chooser).getByRole('alert'))).toBe('https://example.com/x.json: Request failed with 404 Not Found.');
    const box = within(chooser).getByLabelText('URL');
    await user.click(box);
    await user.paste('https://example.com/new.json');
    expect(box.value).toBe('https://example.com/new.json');
    // The browser does not send the form, which would load the page again.
    const sent = [];
    chooser.parentElement.addEventListener('submit', (event) => sent.push(!event.defaultPrevented));
    await user.keyboard('{Enter}');
    await user.click(within(chooser).getByRole('button', { name: 'Add' }));
    expect(addUrl).toHaveBeenCalledTimes(2);
    expect(sent).toEqual([false, false]);
  });

  test('takes chosen files, and files dropped anywhere on it; text dropped in its boxes is theirs', async () => {
    const files = [new File(['{}'], 'a.json'), new File(['{}'], 'b.json')];
    const { chooser, user, addFiles, addDrop } = openPanel();
    const input = within(chooser).getByLabelText('Files to compare');
    const click = vi.spyOn(input, 'click');
    await user.click(within(chooser).getByRole('button', { name: 'Choose files, or drop them here' }));
    expect(click).toHaveBeenCalledTimes(1);
    await user.upload(input, files);
    expect(addFiles.mock.calls).toEqual([[files]]);
    // The same ones can be chosen again.
    expect(input.value).toBe('');
    cleanup();

    // On the page, its panel; over a comparison, the whole page.
    for (const open of [() => openPanel(), () => openDialog()]) {
      const opened = open();
      const target = opened.dialog ? document.querySelector('.modal-overlay') : opened.chooser;
      const area = target.querySelector('.compare-files');
      fireEvent.dragEnter(target, { dataTransfer: { types: ['Files'] } });
      expect(area.classList.contains('dropzone-active')).toBe(true);
      expect(fireEvent.drop(target, { dataTransfer: { types: ['Files'], items: [], files } })).toBe(false);
      expect(area.classList.contains('dropzone-active')).toBe(false);
      expect(opened.addDrop).toHaveBeenCalledTimes(1);
      expect(opened.addDrop.mock.calls[0][0].files.map(({ name }) => name)).toEqual(['a.json', 'b.json']);

      // Not prevented: the browser puts the text in the box.
      expect(fireEvent.drop(within(target).getByLabelText('URL'), { dataTransfer: { types: ['text/plain'], items: [], files: [] } })).toBe(true);
      expect(opened.addDrop).toHaveBeenCalledTimes(1);
      cleanup();
    }
    expect(addDrop).not.toHaveBeenCalled();
  });

  test('its search takes the focus of a database removed, and leaves it where the user put it otherwise', async () => {
    const items = [await item(LONG), await item('beta')];
    const { chooser, user, show, removeItem } = openPanel({ items });
    // The page does not take the focus by itself.
    expect(document.activeElement).toBe(document.body);
    const checkbox = within(chooser).getByRole('checkbox', { name: 'Beta files (beta)' });
    await user.click(checkbox);
    show({ items: [...items] });
    expect(document.activeElement).toBe(checkbox);
    await user.click(within(chooser).getByRole('button', { name: `Remove ${LONG}` }));
    expect(removeItem.mock.calls).toEqual([[items[0].id]]);
    expect(places(chooser).map(text)).toEqual(['−betahttps://example.com/beta.json', '+Choose a database']);
    const search = within(chooser).getByRole('searchbox', { name: 'Catalog' });
    expect(document.activeElement).toBe(search);
    // Only then: the URL typed next is read without moving the focus from its box.
    const box = within(chooser).getByLabelText('URL');
    await user.click(box);
    show({ items: [items[1], await item('gamma', { read: false })] });
    expect(document.activeElement).toBe(box);
  });

  test('its search does not take the focus by itself on a touch screen, whose keyboard would cover the page', async () => {
    const { chooser } = openPanel();
    const focusWith = async (touch) => {
      vi.resetModules();
      vi.stubGlobal('matchMedia', (media) => ({ media, matches: touch && media === '(pointer: coarse)' }));
      const { focusCompareSearch } = await import('../../src/components/CompareChooser.jsx');
      vi.unstubAllGlobals();
      focusCompareSearch();
      return document.activeElement;
    };
    expect(await focusWith(true)).toBe(document.body);
    expect(await focusWith(false)).toBe(within(chooser).getByRole('searchbox', { name: 'Catalog' }));
  });

  test('Copy link copies the page’s, which names what is chosen', async () => {
    window.history.replaceState(null, '', '/#db=https://example.com/alpha.json&compare&filter=arcade');
    const { chooser, user } = openPanel({ items: [await item('alpha')] });
    await user.click(within(chooser).getByRole('button', { name: 'Copy link' }));
    expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/#db=https://example.com/alpha.json&compare&filter=arcade`);
  });
});

describe('the dialog that adds a database to a comparison', () => {
  test('has the compared ones in their places, and compares them all, or is closed', async () => {
    const items = [await item('alpha'), await item('beta')];
    const { dialog, user, compareChosen, closeAdding, show, toggleEntry } = openDialog({ items });
    expect(places(dialog).map(text)).toEqual(['−alphahttps://example.com/alpha.json', '+betahttps://example.com/beta.json', 'Add another']);
    expect(checked(dialog)).toEqual(['Alpha files (alpha)', 'Beta files (beta)']);
    expect(text(within(dialog).getByRole('status'))).toBe('Ready to compare, or add another.');
    await user.click(within(dialog).getByRole('checkbox', { name: `Coin-Op (${LONG})` }));
    expect(toggleEntry.mock.calls).toEqual([[CATALOG[2]]]);
    await user.click(within(dialog).getByRole('button', { name: 'Compare' }));
    expect(compareChosen).toHaveBeenCalledTimes(1);

    show({ items: items.slice(0, 1) });
    expect(within(dialog).getByRole('button', { name: 'Compare' }).disabled).toBe(true);
    // A click outside it is Cancel.
    await user.click(document.querySelector('.modal-overlay'));
    expect(closeAdding).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('has the focus on its search at first, and gives it back to what opened it', async () => {
    const { dialog, user, opener, closeAdding } = openDialog({ items: [await item('alpha'), await item('beta')] });
    expect(document.activeElement).toBe(within(dialog).getByRole('searchbox', { name: 'Catalog' }));
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(closeAdding).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });
});
