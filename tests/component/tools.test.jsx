import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import useToolPlaces from '../../src/hooks/useToolPlaces.js';
import { startRowJump } from '../../src/lib/rowJump.js';
import { catalogRoutes, database, openPage } from './open-page.jsx';
import { addToCompare, fetchFromUrl, stubScroll, text, unstubScroll } from './support.js';

// The two tools on the whole page: the switch between them, and that each comes back as it was left.
// What each loads, and its links, are in the unit flows (tests/unit/flows/tools.test.js).

const [OLD, NEW, OTHER] = ['old', 'new', 'other'].map((name) => `https://example.com/${name}.json`);
const version = (hash) =>
  database('versions_db', {
    files: { 'cores/arcade.rbf': { size: 1, hash, tags: [1] }, 'cores/essential.rbf': { size: 1, hash, tags: [0] }, 'docs/cover.png': { size: 1, hash } },
    folders: { 'cores/': {}, 'docs/': {} },
  });
const TAGS = ['arcade', 'mra', 'console', 'retro', 'alpha', 'beta'];
const ROUTES = {
  [OLD]: { body: version('one') },
  [NEW]: { body: version('two') },
  [OTHER]: {
    body: database('other_db', {
      tag_dictionary: Object.fromEntries(TAGS.map((tag, index) => [tag, index])),
      files: { 'cores/many.rbf': { size: 1, hash: 'm', tags: [0, 1, 2, 3, 4, 5] }, 'docs/cover.png': { size: 1, hash: 'c' }, 'docs/guide.pdf': { size: 1, hash: 'g' } },
      folders: { 'cores/': {}, 'docs/': {} },
    }),
  },
};

const tool = (name) => screen.getByRole('link', { name });
const inspected = (dbId) => screen.findByRole('heading', { name: dbId });
const comparison = () => screen.findByRole('heading', { name: '2 compared databases' });
const row = (name) => [...document.querySelectorAll('#section-files .tree-entry')].find((entry) => text(entry.querySelector('h3')) === name);
const rows = () => [...document.querySelectorAll('#section-files .tree-entry')].map((entry) => text(entry.querySelector('h3')));
const tags = (name) => row(name).querySelectorAll('.tag-chip').length;
const showsDetails = (name) => within(row(name)).queryByRole('button', { name: 'Hide details' }) !== null;
const dialogs = () => [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].map((dialog) => dialog.getAttribute('aria-label'));

// Back or Forward, once the page has gone there.
async function go(delta) {
  await act(async () => {
    const gone = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
    window.history.go(delta);
    await gone;
  });
}

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  unstubScroll();
  window.history.replaceState(null, '', '/');
});

describe('the switch', () => {
  test('goes from one tool to the other, each with its title, and marks the one on the page', async () => {
    const user = openPage('/', ROUTES);
    const links = () => within(screen.getByRole('navigation', { name: 'Tools' })).getAllByRole('link').map((link) => [text(link), link.getAttribute('href'), link.getAttribute('aria-current')]);
    const title = () => [document.title, text(screen.getByRole('heading', { level: 1 }))];
    expect(links()).toEqual([['Inspect', '#', 'page'], ['Compare', '#compare', null]]);
    expect(title()).toEqual(['MiSTer Custom Database Inspector', 'Custom Database Inspector']);
    expect(screen.getByRole('button', { name: 'Fetch database' })).toBeTruthy();

    await user.click(tool('Compare'));
    expect(links()).toEqual([['Inspect', '#', null], ['Compare', '#compare', 'page']]);
    expect(title()).toEqual(['MiSTer Custom Database Comparison', 'Custom Database Comparison']);
    expect(screen.getByRole('heading', { name: 'Choose what to compare' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Fetch database' })).toBeNull();
    expect(window.location.hash).toBe('#compare');
    // The switch keeps the focus.
    expect(document.activeElement).toBe(tool('Compare'));

    // The one on the page goes nowhere.
    const { length } = window.history;
    await user.click(tool('Compare'));
    expect(window.history.length).toBe(length);
    await user.click(tool('Inspect'));
    expect(title()).toEqual(['MiSTer Custom Database Inspector', 'Custom Database Inspector']);
    expect(screen.getByRole('button', { name: 'Fetch database' })).toBeTruthy();
    expect(window.location.hash).toBe('');
  });

  test('leaves the clicks that open another tab or window to the browser', () => {
    openPage('/', ROUTES);
    // What is left to the browser, which these tests keep from following the link.
    const left = [];
    const seen = (event) => {
      left.push(!event.defaultPrevented);
      event.preventDefault();
    };
    window.addEventListener('click', seen);
    for (const key of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) {
      fireEvent.click(tool('Compare'), { [key]: true });
    }
    expect(screen.getByRole('button', { name: 'Fetch database' })).toBeTruthy();
    fireEvent.click(tool('Compare'));
    window.removeEventListener('click', seen);
    expect(left).toEqual([true, true, true, true, false]);
    expect(screen.getByRole('heading', { name: 'Choose what to compare' })).toBeTruthy();
  });
});

describe('a tool comes back as it was left', () => {
  test('with its rows closed, their details shown and all their tags', async () => {
    const user = openPage(`/#db=${OLD}&db=${NEW}&compare`, ROUTES);
    expect(await comparison()).toBeTruthy();
    await waitFor(() => expect(rows()).toEqual(['cores', 'arcade.rbf', 'essential.rbf', 'docs', 'cover.png']));
    await user.click(within(row('cores')).getByRole('button', { name: '-' }));
    await user.click(within(row('cover.png')).getByRole('button', { name: 'Show details' }));
    const comparedRows = ['cores', 'docs', 'cover.png'];
    expect([rows(), showsDetails('cover.png'), showsDetails('docs')]).toEqual([comparedRows, true, false]);

    await user.click(tool('Inspect'));
    await fetchFromUrl(user, OTHER);
    expect(await inspected('other_db')).toBeTruthy();
    // Another list, with the same rows, starts afresh.
    await waitFor(() => expect(rows()).toEqual(['cores', 'many.rbf', 'docs', 'cover.png', 'guide.pdf']));
    expect([showsDetails('cover.png'), tags('many.rbf')]).toEqual([false, 4]);
    await user.click(within(row('many.rbf')).getByRole('button', { name: '+2 more tags' }));
    await user.click(within(row('docs')).getByRole('button', { name: '-' }));

    await user.click(tool('Compare'));
    expect([rows(), showsDetails('cover.png'), showsDetails('docs')]).toEqual([comparedRows, true, false]);
    await user.click(tool('Inspect'));
    expect([rows(), tags('many.rbf')]).toEqual([['cores', 'many.rbf', 'docs'], 6]);
    // Back and Forward too.
    await go(-1);
    expect([rows(), showsDetails('cover.png')]).toEqual([comparedRows, true]);
    await go(1);
    expect([rows(), tags('many.rbf')]).toEqual([['cores', 'many.rbf', 'docs'], 6]);
  });

  test('with its sections open or closed, and its list of databases where it was', async () => {
    const user = openPage(`/#db=${OTHER}`, { ...ROUTES, ...catalogRoutes([{ dbId: 'versions_db', url: OLD, title: 'Old' }]) });
    expect(await inspected('other_db')).toBeTruthy();
    const open = () => [...document.querySelectorAll('main details')].map((section) => [section.id, section.open]);
    const allOpen = [['section-filter', true], ['section-files', true], ['section-issues', true]];
    expect(open()).toEqual(allOpen);
    document.getElementById('section-files').open = false;

    await user.click(tool('Compare'));
    const list = () => screen.getByRole('group', { name: 'Catalog results' });
    await waitFor(() => expect(list()).toBeTruthy());
    expect(list().scrollTop).toBe(0);
    list().scrollTop = 120;
    await user.type(screen.getByRole('searchbox', { name: 'Catalog' }), 'old');

    await user.click(tool('Inspect'));
    expect(open()).toEqual([['section-filter', true], ['section-files', false], ['section-issues', true]]);
    await user.click(tool('Compare'));
    expect(list().scrollTop).toBe(120);
    expect(screen.getByRole('searchbox', { name: 'Catalog' }).value).toBe('old');

    // What opens anew has its sections open.
    await user.click(tool('Inspect'));
    await fetchFromUrl(user, OLD);
    await user.click(within(await screen.findByRole('dialog', { name: 'Combine with the loaded databases?' })).getByRole('button', { name: 'Load alone' }));
    expect(await inspected('versions_db')).toBeTruthy();
    expect(open()).toEqual(allOpen);
  });

  test('where the page was in it, held by a dialog or not, and at the top with something new', async () => {
    stubScroll();
    const user = openPage(`/#db=${OTHER}`, ROUTES);
    expect(await inspected('other_db')).toBeTruthy();
    window.scrollTo(0, 900);
    // The loaded database, chosen to compare.
    await user.click(screen.getByRole('button', { name: 'Compare with…' }));
    expect(window.scrollY).toBe(0);
    window.scrollTo(0, 300);
    await user.click(tool('Inspect'));
    expect(window.scrollY).toBe(900);

    // Its terms hold the page still. Back leaves them there, and Forward returns to them.
    await user.click(screen.getByRole('button', { name: 'Terms' }));
    expect([dialogs(), document.body.style.top, window.scrollY]).toEqual([['Filter terms'], '-900px', 0]);
    await go(-1);
    expect([dialogs(), document.body.style.position, window.scrollY]).toEqual([[], '', 300]);
    await go(1);
    expect([dialogs(), document.body.style.top]).toEqual([['Filter terms'], '-900px']);
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect([document.body.style.position, window.scrollY]).toEqual(['', 900]);

    // The comparison takes the place of the choice.
    await user.click(tool('Compare'));
    expect(window.scrollY).toBe(300);
    await addToCompare(user, document.querySelector('.compare-panel'), OLD);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Compare' }).disabled).toBe(false));
    await user.click(screen.getByRole('button', { name: 'Compare' }));
    expect(await comparison()).toBeTruthy();
    expect(window.scrollY).toBe(0);
  });

  test('and nothing that was still moving the page moves it there', () => {
    const model = { subscribe: () => () => {}, getState: () => ({ tool: 'inspect' }) };
    const Places = ({ tool: shown, arrivals }) => {
      useToolPlaces(model, { tool: shown, arrivals });
      return null;
    };
    const { rerender } = render(<Places tool="inspect" arrivals={0} />);
    // The same again, something new in it, the other tool, and something new in that.
    const ends = [['inspect', 0], ['inspect', 1], ['compare', 1], ['compare', 2]].map(([shown, arrivals]) => {
      const jump = startRowJump({ current: null });
      rerender(<Places tool={shown} arrivals={arrivals} />);
      return jump.ended;
    });
    expect(ends).toEqual([false, true, true, true]);
  });

  test('or at its top, when the page has not shown it yet', async () => {
    stubScroll();
    const user = openPage('/', ROUTES);
    window.scrollTo(0, 500);
    await user.click(tool('Compare'));
    expect(window.scrollY).toBe(0);
  });

  test('with its details shown or not, as its link says', async () => {
    const user = openPage(`/#db=${OLD}&db=${NEW}&compare&detailed`, ROUTES);
    expect(await comparison()).toBeTruthy();
    const detailed = () => screen.getByRole('button', { name: 'Detailed toggle' }).getAttribute('aria-pressed');
    expect(detailed()).toBe('true');
    await user.click(tool('Inspect'));
    await fetchFromUrl(user, OTHER);
    expect(await inspected('other_db')).toBeTruthy();
    expect([detailed(), window.location.hash]).toEqual(['false', `#db=${OTHER}`]);
    await user.click(tool('Compare'));
    expect([detailed(), window.location.hash]).toEqual(['true', `#db=${OLD}&db=${NEW}&compare&detailed`]);
    await user.click(screen.getByRole('button', { name: 'Detailed toggle' }));
    await waitFor(() => expect(detailed()).toBe('false'));
    await user.click(tool('Inspect'));
    await user.click(screen.getByRole('button', { name: 'Detailed toggle' }));
    await waitFor(() => expect(detailed()).toBe('true'));
    await user.click(tool('Compare'));
    expect(detailed()).toBe('false');

    // Clear leaves neither the link nor the next comparison with them.
    await user.click(screen.getByRole('button', { name: 'Detailed toggle' }));
    await waitFor(() => expect(detailed()).toBe('true'));
    await user.click(screen.getByRole('button', { name: 'Clear databases' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear' }));
    expect(window.location.hash).toBe('#compare');
    for (const url of [OLD, NEW]) {
      await addToCompare(user, document.querySelector('.compare-panel'), url);
    }
    await waitFor(() => expect(screen.getByRole('button', { name: 'Compare' }).disabled).toBe(false));
    await user.click(screen.getByRole('button', { name: 'Compare' }));
    expect(await comparison()).toBeTruthy();
    expect([detailed(), window.location.hash]).toEqual(['false', `#db=${OLD}&db=${NEW}&compare`]);
  });
});

describe('what covers the page belongs to the tool it was opened in', () => {
  test('find-in-page closes when the page goes to the other tool', async () => {
    const user = openPage(`/#db=${OLD}&db=${NEW}&compare`, ROUTES);
    expect(await comparison()).toBeTruthy();
    await user.keyboard('{Control>}f{/Control}');
    await user.type(await screen.findByLabelText('Search text'), 'arcade');
    await waitFor(() => expect(text(document.querySelector('.find-bar-count'))).toBe('1 of 1'));
    await user.click(tool('Inspect'));
    expect(screen.queryByRole('search')).toBeNull();
    await user.click(tool('Compare'));
    expect(screen.queryByRole('search')).toBeNull();
  });

  test.each([
    ['the terms', 'Filter terms', (user) => user.click(screen.getByRole('button', { name: 'Terms' }))],
    ['the explorer', 'Explorer', (user) => user.click(screen.getAllByRole('button', { name: 'Explorer' })[0])],
    ['an image', 'cover.png', (user) => user.click(within(row('cover.png')).getByRole('button', { name: 'VIEW' }))],
    ['the install dialog', 'Install “other_db” on MiSTer', (user) => user.click(screen.getByRole('button', { name: 'Install' }))],
    ['the install dialog of every database', 'Install all loaded databases on MiSTer', () => act(() => window.install_all())],
    ['a failed download', 'Download error', (user) => user.click(within(row('guide.pdf')).getByRole('button', { name: /DOWNLOAD/i }))],
  ])('%s', async (_what, name, open) => {
    const user = openPage(`/#db=${OLD}&db=${NEW}&compare`, ROUTES);
    expect(await comparison()).toBeTruthy();
    await user.click(tool('Inspect'));
    await fetchFromUrl(user, OTHER);
    expect(await inspected('other_db')).toBeTruthy();
    await waitFor(() => expect(row('guide.pdf')).toBeTruthy());
    await open(user);
    await waitFor(() => expect(dialogs()).toEqual([name]));
    const { hash } = window.location;

    // Back twice: the inspector before the database, and the comparison.
    await go(-2);
    expect(screen.getByRole('heading', { name: '2 compared databases' })).toBeTruthy();
    expect([dialogs(), document.body.style.position]).toEqual([[], '']);
    await go(2);
    expect([dialogs(), window.location.hash]).toEqual([[name], hash]);
  });

  test('the install dialog of one of several', async () => {
    const user = openPage(`/#db=${OLD}&db=${NEW}&compare`, ROUTES);
    expect(await comparison()).toBeTruthy();
    window.history.pushState(null, '', `/#db=${OTHER}&db=${OLD}`);
    act(() => window.dispatchEvent(new PopStateEvent('popstate')));
    expect(await screen.findByRole('heading', { name: '2 combined databases' })).toBeTruthy();
    await user.click(screen.getAllByRole('button', { name: 'Install' })[0]);
    expect(dialogs()).toEqual(['Install “other_db” on MiSTer']);
    await go(-1);
    expect(screen.getByRole('heading', { name: '2 compared databases' })).toBeTruthy();
    expect(dialogs()).toEqual([]);
    await go(1);
    expect(dialogs()).toEqual(['Install “other_db” on MiSTer']);
  });

  test('the terms and an image of a comparison, too', async () => {
    const user = openPage(`/#db=${OTHER}`, ROUTES);
    expect(await inspected('other_db')).toBeTruthy();
    window.history.pushState(null, '', `/#db=${OLD}&db=${NEW}&compare`);
    act(() => window.dispatchEvent(new PopStateEvent('popstate')));
    expect(await comparison()).toBeTruthy();
    await waitFor(() => expect(row('cover.png')).toBeTruthy());
    for (const [name, button] of [['Filter terms', () => screen.getByRole('button', { name: 'Terms' })], ['cover.png', () => within(row('cover.png')).getAllByRole('button', { name: 'VIEW' })[0]]]) {
      await user.click(button());
      expect(dialogs()).toEqual([name]);
      await go(-1);
      expect(screen.getByRole('heading', { name: 'other_db' })).toBeTruthy();
      expect(dialogs()).toEqual([]);
      await go(1);
      expect(dialogs()).toEqual([name]);
      await user.keyboard('{Escape}');
      expect(dialogs()).toEqual([]);
    }
  });
});

describe('Compare’s page', () => {
  test('says from the start that the databases of its link are being loaded', async () => {
    openPage(`/#db=${OLD}&db=${NEW}&compare`, ROUTES);
    const loading = () => [...document.querySelectorAll('.loading-screen')].map(text);
    expect(loading()).toHaveLength(1);
    expect(loading()[0]).toContain('Database is being loaded');
    expect([screen.queryByRole('heading', { name: 'Choose what to compare' }), screen.queryByRole('heading', { name: 'No database loaded yet' })]).toEqual([null, null]);
    expect(await comparison()).toBeTruthy();
    expect(loading()).toEqual([]);
  });

  test('shows its own errors, and the inspector’s are not there', async () => {
    const gone = 'https://example.com/gone.json';
    const alone = 'https://example.com/alone.json';
    const user = openPage('/', { ...ROUTES, [gone]: { status: 404, body: '' }, [alone]: { status: 500, body: '' } });
    const errors = () => [...document.querySelectorAll('.results-stack .status.error')].map(text);
    await fetchFromUrl(user, alone);
    await waitFor(() => expect(errors()).toEqual([expect.stringContaining('500')]));
    await user.click(tool('Compare'));
    // Only the catalog's.
    expect([screen.queryByRole('alert'), errors()]).toEqual([null, ['Failed to fetch']]);
    await addToCompare(user, document.querySelector('.compare-panel'), gone);
    await waitFor(() => expect(text(screen.getByRole('alert'))).toContain('404'));
    await user.click(tool('Inspect'));
    expect(errors()).toEqual([expect.stringContaining('500')]);
  });

  test('shows nothing of the inspector: its databases, what it adds to them, or a list to choose from', async () => {
    const [list, late] = ['https://example.com/downloader.ini', 'https://example.com/late.json'];
    const user = openPage(`/#db=${OTHER}&db=${OLD}`, {
      ...ROUTES,
      [list]: { contentType: 'text/plain', body: `[one]\ndb_url=${OLD}\n\n[two]\ndb_url=${NEW}\n` },
      [late]: new Promise(() => {}),
    });
    const shown = () => [
      screen.queryByRole('heading', { name: '2 combined databases' }),
      screen.queryByText(`Fetching ${late}...`),
      screen.queryByRole('button', { name: 'Browse entries' }),
    ].map(Boolean);
    expect(await screen.findByRole('heading', { name: '2 combined databases' })).toBeTruthy();
    await fetchFromUrl(user, list);
    expect(await screen.findByRole('dialog', { name: 'Choose databases from this list' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await fetchFromUrl(user, late);
    await waitFor(() => expect(shown()).toEqual([true, true, true]));
    await user.click(tool('Compare'));
    expect(await comparison()).toBeTruthy();
    expect(shown()).toEqual([false, false, false]);
    await user.click(tool('Inspect'));
    expect(shown()).toEqual([true, true, true]);
  });

  test('says over a comparison which database of its link could not be read, and in the dialog what it could not add', async () => {
    const gone = 'https://example.com/gone.json';
    const user = openPage(`/#db=${OLD}&db=${NEW}&db=${gone}&compare`, { ...ROUTES, [gone]: { status: 404, body: '' } });
    expect(await comparison()).toBeTruthy();
    const errors = () => [...document.querySelectorAll('.results-stack .status.error')].map(text);
    expect(errors()).toEqual([expect.stringContaining('404')]);
    await user.click(screen.getByRole('button', { name: 'Add database' }));
    const dialog = screen.getByRole('dialog', { name: 'Add a database' });
    expect([errors(), within(dialog).queryByRole('alert')]).toEqual([[], null]);
    await addToCompare(user, dialog, gone);
    await waitFor(() => expect(text(within(dialog).getByRole('alert'))).toContain('404'));
    expect(errors()).toEqual([]);
  });

  test('gives the focus to the search when what was pressed is gone', async () => {
    const user = openPage(`/#db=${OTHER}`, ROUTES);
    expect(await inspected('other_db')).toBeTruthy();
    // The switch is still there.
    await user.click(tool('Compare'));
    expect(document.activeElement).toBe(tool('Compare'));
    await user.click(tool('Inspect'));
    await user.click(screen.getByRole('button', { name: 'Compare with…' }));
    const search = () => screen.getByRole('searchbox', { name: 'Catalog' });
    expect(document.activeElement).toBe(search());
    await addToCompare(user, document.querySelector('.compare-panel'), OLD);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Compare' }).disabled).toBe(false));
    await user.click(screen.getByRole('button', { name: 'Compare' }));
    expect(await comparison()).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear databases' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Clear the compared databases?' })).getByRole('button', { name: 'Clear' }));
    expect(document.activeElement).toBe(search());
    // Pressing the tool that is on the page does not bring the inspector's database back.
    await user.click(tool('Compare'));
    expect(document.querySelectorAll('.compare-place-empty')).toHaveLength(2);
  });
});
