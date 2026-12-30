import { afterEach, describe, expect, test, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import TreeSection from '../../src/components/tree/TreeSection.jsx';
import { holdPage } from '../../src/lib/pageScroll.js';
import { compared, stubScroll, text, unstubScroll } from './support.js';

// A tree list: the bars of runs of entries only the same compared databases have, and compressing them;
// the jumps to rows, those inside a compressed run included; and the list under a dialog, and the button to
// its top. jsdom has no layout: where jumps land, and where compressing a run from the middle of it leaves
// the page, are checked in a browser (large-tree.spec.js).

const listed = (count, name) => Array.from({ length: count }, (_, index) => name(String(index).padStart(2, '0')));
const database = (dbId, paths, extra = {}) => ({
  db_id: dbId,
  v: 1,
  timestamp: 1,
  base_files_url: 'https://example.com/',
  files: Object.fromEntries(paths.map((path) => [path, { hash: path, size: 1 }])),
  folders: {},
  ...extra,
});
// Few, so jsdom, which measures nothing, draws the whole list.
const CORES = listed(10, (number) => `cores/core_${number}.rbf`);
const BOTH = ['cores/last.rbf', 'readme.txt'];

// What a dialog does to the page behind it.
let release = null;
const openDialog = () => { release = holdPage(); };
function closeDialog() {
  release?.();
  release = null;
}

afterEach(() => {
  closeDialog();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  unstubScroll();
});

function Section(props) {
  return (
    <TreeSection
      label="Content"
      title="Files and folders"
      listClassName="tree-root"
      emptyMessage="Nothing"
      anchor="files"
      detailed={false}
      {...props}
    />
  );
}

// What the list shows: the names of its rows, and its bars in brackets.
const list = () => [...document.querySelectorAll('.tree-root .tree-entry')].map((row) => (row.matches('.tree-run') ? `[${text(row.querySelector('.tree-run-text'))}]` : text(row.querySelector('h3'))));
const bar = (name) => screen.getByRole('button', { name: new RegExp(`${name}.*(Compress|Expand)$`) });

describe('a run of entries that only the same databases have', () => {
  test('starts compressed into a bar that says how many there are and whose, all of it the button that shows them, and compresses them again', async () => {
    const { filesIndex, file } = await compared([database('old_db', [...CORES, ...BOTH]), database('new_db', BOTH)]);
    render(<Section index={filesIndex} />);
    const user = userEvent.setup();
    const [names, whole] = [CORES.map((path) => path.slice(6)), '[10 files only in old_db]'];
    expect(list()).toEqual(['cores', whole, 'last.rbf', 'readme.txt']);

    // In its databases' color, with their mark, which the text says too.
    const button = bar('10 files only in old_db');
    const row = button.closest('.tree-entry');
    expect(button.textContent).toContain('Expand');
    expect(button.title).toBe('10 files only in old_db');
    expect(row.classList.contains('tree-entry-diff')).toBe(true);
    expect(row.style.getPropertyValue('--diff-row')).toBe('var(--side-a-row)');
    expect(text(row.querySelector('.diff-mark'))).toBe('−');
    // It is as deep as its entries, and its folder's guide goes on past it, since the folder has more after it.
    expect(row.style.getPropertyValue('--tree-depth')).toBe(String(file('core_00.rbf').depth));
    expect(row.querySelector('.tree-guide-parent').classList.contains('tree-guide-parent-continue')).toBe(true);

    await user.click(button);
    expect(list()).toEqual(['cores', whole, ...names, 'last.rbf', 'readme.txt']);
    expect(bar('10 files').textContent).toContain('Compress');
    expect(row.querySelector('.tree-guide-parent-continue')).toBeTruthy();

    await user.click(bar('10 files'));
    expect(list()).toEqual(['cores', whole, 'last.rbf', 'readme.txt']);
  });

  test('at the end of its folder, the folder’s guide ends at the bar until the run is expanded', async () => {
    const { filesIndex } = await compared([database('old_db', ['cores/a.rbf']), database('new_db', ['cores/a.rbf', ...CORES])]);
    render(<Section index={filesIndex} />);
    const continues = () => Boolean(bar('10 files only in new_db').closest('.tree-entry').querySelector('.tree-guide-parent-continue'));
    expect(continues()).toBe(false);
    await userEvent.setup().click(bar('10 files'));
    expect(continues()).toBe(true);
  });

  test('expanding one shows its folders closed, each to open on its own, and as they were left when it is expanded again', async () => {
    const folders = listed(3, (number) => [`_New ${number}/file.rbf`, `_New ${number}/_More/other.rbf`]).flat();
    const { filesIndex } = await compared([database('old_db', BOTH), database('new_db', [...folders, ...BOTH])]);
    render(<Section index={filesIndex} />);
    const user = userEvent.setup();
    const [whole, rest] = ['[6 folders and 6 files only in new_db]', ['cores', 'last.rbf', 'readme.txt']];
    expect(list()).toEqual([whole, ...rest]);
    await user.click(bar('6 folders'));
    expect(list()).toEqual([whole, '_New 00', '_New 01', '_New 02', ...rest]);

    const opened = [whole, '_New 00', '_New 01', '_More', 'file.rbf', '_New 02', ...rest];
    await user.click(within(screen.getByRole('heading', { name: '_New 01' }).closest('.tree-entry')).getByRole('button', { name: '+' }));
    expect(list()).toEqual(opened);
    await user.click(bar('6 folders'));
    expect(list()).toEqual([whole, ...rest]);
    await user.click(bar('6 folders'));
    expect(list()).toEqual(opened);
  });

  test('a folder that only one database has starts closed when it is as long as a run', async () => {
    const { filesIndex } = await compared([database('old_db', BOTH), database('new_db', ['_New/1.rbf', '_New/2.rbf', '_New/3.rbf', ...BOTH])]);
    render(<Section index={filesIndex} />);
    expect(list()).toEqual(['_New', 'cores', 'last.rbf', 'readme.txt']);
    await userEvent.setup().click(screen.getByRole('button', { name: '+' }));
    expect(list()).toEqual(['_New', '1.rbf', '2.rbf', '3.rbf', 'cores', 'last.rbf', 'readme.txt']);
  });

  test('Open all shows everything; Close all closes the folders and compresses the runs, inside the folders too', async () => {
    const folders = listed(3, (number) => listed(4, (file) => `_New ${number}/file_${file}.rbf`)).flat();
    const { filesIndex } = await compared([database('old_db', [...CORES, ...BOTH]), database('new_db', [...folders, ...BOTH])]);
    render(<Section index={filesIndex} />);
    const user = userEvent.setup();
    const [added, removed] = ['[3 folders and 12 files only in new_db]', '[10 files only in old_db]'];
    const start = [added, 'cores', removed, 'last.rbf', 'readme.txt'];
    expect(list()).toEqual(start);

    await user.click(screen.getByRole('button', { name: 'Open all' }));
    expect(list()).toEqual([
      added,
      ...listed(3, (number) => [`_New ${number}`, ...listed(4, (file) => `file_${file}.rbf`)]).flat(),
      'cores',
      removed,
      ...CORES.map((path) => path.slice(6)),
      'last.rbf',
      'readme.txt',
    ]);
    await user.click(screen.getByRole('button', { name: 'Close all' }));
    expect(list()).toEqual([added, 'cores', 'readme.txt']);
    await user.click(screen.getByRole('button', { name: '+' }));
    expect(list()).toEqual(start);
    // The folders inside a run are closed too.
    await user.click(bar('3 folders and 12 files'));
    expect(list().slice(0, 5)).toEqual([added, '_New 00', '_New 01', '_New 02', 'cores']);
  });

  test('a list without one closes and opens its folders all the same', async () => {
    const { filesIndex } = await compared([database('old_db', BOTH), database('new_db', BOTH)]);
    render(<Section index={filesIndex} />);
    const user = userEvent.setup();
    expect(list()).toEqual(['cores', 'last.rbf', 'readme.txt']);
    await user.click(screen.getByRole('button', { name: 'Close all' }));
    expect(list()).toEqual(['cores', 'readme.txt']);
    await user.click(screen.getByRole('button', { name: 'Open all' }));
    expect(list()).toEqual(['cores', 'last.rbf', 'readme.txt']);
  });

  test.each([
    ['', () => {}],
    [', which a dialog may hold', () => { openDialog(); vi.stubGlobal('scrollY', 0); }],
  ])('from the middle of it, a button compresses it, and draws the list where that leaves the page%s, in the same go', async (_held, cover) => {
    // The run starts far below what the list always draws, its first rows.
    const both = [...listed(99, (number) => `a_shared_${number}.rbf`), ...listed(99, (number) => `z_shared_${number}.rbf`)];
    const { filesIndex } = await compared([database('old_db', [...listed(99, (number) => `only_${number}.rbf`), ...both]), database('new_db', both)]);
    layOutList();
    vi.spyOn(window, 'scrollTo').mockImplementation((_left, top) => vi.stubGlobal('scrollY', top));
    const drawFrame = holdFrames();
    render(<Section index={filesIndex} />);
    const button = () => document.querySelector('.compress-run');
    act(() => screen.getByRole('button', { name: 'Open all' }).click());
    // There is none while its bar is on the screen.
    expect(button()).toBeNull();
    scrollPageTo(11_000);
    await drawFrame();
    const whole = '[99 files only in old_db]';
    expect(list()).not.toContain(whole);
    expect(text(button())).toBe('−Compress 99 files');
    expect(button().title).toBe('99 files only in old_db');
    expect(button().style.getPropertyValue('--diff')).toBe('var(--side-a)');

    cover();
    act(() => button().click());
    const at = list().indexOf(whole);
    expect(list().slice(at - 1, at + 2)).toEqual(['a_shared_98.rbf', whole, 'z_shared_00.rbf']);
    expect(button()).toBeNull();
  });

  test('archives make runs too, and so do entries that several of four databases have, in a stripe of each color', async () => {
    const archive = (id) => ({
      description: `Bundle ${id}`,
      extract: 'all',
      target_folder: 'games/',
      archive_file: { url: 'https://example.com/a.zip', size: 1, hash: 'h' },
      summary_inline: { files: Object.fromEntries(listed(6, (number) => [`games/${id}/${number}.bin`, { arc_id: id, size: 1, hash: 'h' }])), folders: {} },
    });
    const withArchives = { archives: { a: archive('a'), b: archive('b') } };
    const { filesIndex, archivesIndex } = await compared([
      database('alpha', BOTH),
      database('beta', [...CORES, ...BOTH], withArchives),
      database('gamma', BOTH),
      database('delta', [...CORES, ...BOTH], withArchives),
    ]);
    render(<Section index={filesIndex} />);
    render(<Section index={archivesIndex} title="Archives" anchor="archives" />);
    for (const name of ['10 files only in beta and delta', '2 archives, 4 folders and 12 files only in beta and delta']) {
      const row = screen.getByRole('button', { name: `${name} Expand` }).closest('.tree-entry');
      expect(text(row.querySelector('.diff-mark'))).toBe('BD');
      expect(row.style.getPropertyValue('--diff-row')).toBe('linear-gradient(90deg, var(--side-b-row) 0% 50%, var(--side-d-row) 50% 100%)');
    }
  });
});

describe('far down a list', () => {
  const files = listed(300, (number) => `cores/core_${number}.rbf`);

  test('a dialog leaves the rows behind it as they are, and the page where it was once it closes', async () => {
    const { filesIndex } = await compared([database('old_db', files), database('new_db', files)]);
    stubScroll();
    layOutList();
    const moves = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    vi.useFakeTimers();
    const drawFrame = holdFrames();
    const shown = () => [document.querySelector('.tree-root').style.height, ...list()];
    // What the page shows once it has scrolled, in each frame until it is still.
    const framesAfter = async (scroll) => {
      scroll();
      window.dispatchEvent(new Event('scroll'));
      const frames = [];
      for (let frame = 0; frame < 5; frame += 1) {
        await drawFrame();
        frames.push(shown());
        await act(() => vi.advanceTimersByTimeAsync(200));
      }
      return frames;
    };
    render(<Section index={filesIndex} />);
    await framesAfter(() => window.scrollTo(0, 5000));
    const before = shown();
    // Its first rows, always drawn, and those near the screen.
    expect(['core_00.rbf', 'core_12.rbf', 'core_17.rbf', 'core_29.rbf'].map((name) => before.includes(name))).toEqual([true, false, true, false]);
    moves.mockClear();

    const allTheSame = Array.from({ length: 5 }, () => before);
    expect(await framesAfter(openDialog)).toEqual(allTheSame);
    expect(window.scrollY).toBe(0);
    expect(await framesAfter(closeDialog)).toEqual(allTheSame);
    expect(moves).not.toHaveBeenCalled();
    expect(window.scrollY).toBe(5000);
  });

  test('the button to the top of its section goes there, and again as what is above it is measured', async () => {
    const { filesIndex } = await compared([database('old_db', files), database('new_db', files)]);
    let top = -5000;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function getBoundingClientRect() {
      return this.id === 'section-files' ? { ...boxOf(top), height: 9000 } : boxOf(1000);
    });
    const scrolledTo = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function scrollIntoView() {
      scrolledTo.push(this.id);
      top = 0;
    });
    vi.useFakeTimers();
    render(<Section index={filesIndex} />);
    act(() => screen.getByRole('button', { name: 'Scroll to top of section' }).click());
    expect(scrolledTo).toEqual(['section-files']);
    top = -21;
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect([scrolledTo, top]).toEqual([['section-files', 'section-files'], 0]);
    // Once it is still, the page is left alone.
    await act(() => vi.advanceTimersByTimeAsync(2000));
    top = -21;
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(scrolledTo).toHaveLength(2);
  });
});

// jsdom's boxes are empty, so the rows' are given: 40px each, at `top` on the screen.
const boxOf = (top) => ({ top, bottom: top + 40, left: 0, right: 0, width: 0, height: 40, x: 0, y: top });

// The same for the rows, below the screen, of a list that starts at the top of the page, which its body
// carries up while a dialog holds it.
const layOutList = () =>
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function getBoundingClientRect() {
    return boxOf(this.classList.contains('tree-root') ? (Number.parseFloat(document.body.style.top) || 0) - window.scrollY : 1000);
  });

function scrollPageTo(top) {
  vi.stubGlobal('scrollY', top);
  window.dispatchEvent(new Event('scroll'));
}

// The page's frames, each drawn when a test says so.
function holdFrames() {
  let [frame, asked] = [new Map(), 0];
  vi.stubGlobal('requestAnimationFrame', (callback) => {
    asked += 1;
    frame.set(asked, callback);
    return asked;
  });
  vi.stubGlobal('cancelAnimationFrame', (id) => frame.delete(id));
  return () =>
    act(() => {
      const callbacks = [...frame.values()];
      frame = new Map();
      for (const callback of callbacks) callback(0);
    });
}

describe('a jump to a row', () => {
  // A find-in-page match, as the page hands it to the section it is in.
  const match = (index, name, token) => {
    const row = [...index.rowsById.values()].find((candidate) => candidate.node.name === name);
    return { rowId: row.id, section: 'filesystem', matchPart: 'name', query: name, token };
  };
  const advance = (time) => act(() => vi.advanceTimersByTime(time));

  test('opens the compressed run, and the folder, that the row is in, and finds it where they put it', async () => {
    const folders = listed(8, (number) => listed(30, (file) => `_New ${number}/file_${number}_${file}.rbf`)).flat();
    const { filesIndex } = await compared([database('old_db', BOTH), database('new_db', [...folders, ...BOTH])]);
    const scrolls = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(boxOf(1000));
    const { rerender } = render(<Section index={filesIndex} />);
    expect(list()).toEqual(['[8 folders and 240 files only in new_db]', 'cores', 'last.rbf', 'readme.txt']);

    vi.useFakeTimers();
    rerender(<Section index={filesIndex} searchMatch={match(filesIndex, 'file_06_29.rbf', 1)} />);
    await advance(100);
    // Its folder is the only one open.
    expect(list().slice(0, 9)).toEqual(['[8 folders and 240 files only in new_db]', ...listed(7, (number) => `_New ${number}`), 'file_06_00.rbf']);
    // Its row is not drawn yet. It is the 38th of the list, after the bar, seven folders and 29 files, and
    // goes to the middle of the window: rows measure 40px, or are estimated at 63 and 74.
    expect(document.getElementById(`row-${match(filesIndex, 'file_06_29.rbf').rowId}`)).toBeNull();
    expect(scrolls).toHaveBeenCalledTimes(1);
    expect(scrolls.mock.calls[0][1]).toBeGreaterThan(1000 + 37 * 40 - window.innerHeight / 2 - 1);
  });

  // Records the rows the page scrolls to.
  const recordScrolls = () => {
    const scrolledTo = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function scrollIntoView() {
      scrolledTo.push(this.id.split('/').at(-1));
    });
    return scrolledTo;
  };

  test('ends the jump before it, whose late corrections would take the page back, and settles on its own row even if it is on the screen', async () => {
    const { filesIndex } = await compared([database('old_db', [...CORES, ...BOTH]), database('new_db', BOTH)]);
    const scrolledTo = recordScrolls();
    const boxes = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(boxOf(1000));
    vi.useFakeTimers();
    const { rerender } = render(<Section index={filesIndex} searchMatch={match(filesIndex, 'core_01.rbf', 1)} />);
    await advance(100);
    expect(scrolledTo).toEqual(['core_01.rbf']);

    // The page brought the next row to the screen, but its rows are not measured yet.
    boxes.mockReturnValue(boxOf(200));
    rerender(<Section index={filesIndex} searchMatch={match(filesIndex, 'core_02.rbf', 2)} />);
    await advance(2000);
    // It scrolls there, and again once they are.
    expect(scrolledTo).toEqual(['core_01.rbf', 'core_02.rbf', 'core_02.rbf']);

    // With nothing left to settle, a row on the screen stays where it is, and so does the next.
    for (const [name, token] of [['core_03.rbf', 3], ['core_04.rbf', 4]]) {
      rerender(<Section index={filesIndex} searchMatch={match(filesIndex, name, token)} />);
      await advance(2000);
      expect(scrolledTo).toHaveLength(3);
    }

    // One that another follows before the page draws does not start.
    boxes.mockReturnValue(boxOf(1000));
    rerender(<Section index={filesIndex} searchMatch={match(filesIndex, 'core_05.rbf', 5)} />);
    rerender(<Section index={filesIndex} searchMatch={match(filesIndex, 'core_06.rbf', 6)} />);
    await advance(2000);
    expect(scrolledTo.slice(3)).toEqual(['core_06.rbf', 'core_06.rbf']);
  });

  test('corrects itself only once the page has drawn where it scrolled to, however long that takes', async () => {
    const files = listed(80, (number) => `cores/core_${number}.rbf`);
    const { filesIndex } = await compared([database('old_db', files), database('new_db', files)]);
    const scrolledTo = recordScrolls();
    const scrolls = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    layOutList();
    vi.useFakeTimers();
    const drawFrame = holdFrames();

    // The row is far from those drawn, so the page first scrolls to where it should be.
    const { rerender } = render(<Section index={filesIndex} searchMatch={match(filesIndex, 'core_70.rbf', 1)} />);
    await advance(5000);
    expect(scrolls).not.toHaveBeenCalled();
    await drawFrame();
    await advance(1);
    expect(scrolls).toHaveBeenCalledTimes(1);
    await advance(5000);
    expect(scrolls).toHaveBeenCalledTimes(1);
    await drawFrame();
    await advance(200);
    expect(scrolls).toHaveBeenCalledTimes(2);
    await advance(5000);
    expect(scrolls).toHaveBeenCalledTimes(2);
    // The page is there now, and draws the row: it scrolls to it, and again a frame later.
    scrollPageTo(scrolls.mock.calls[1][1]);
    await drawFrame();
    await advance(200);
    expect(scrolledTo).toEqual(['core_70.rbf']);
    await advance(5000);
    expect(scrolledTo).toHaveLength(1);
    await drawFrame();
    await advance(300);
    expect(scrolledTo).toEqual(['core_70.rbf', 'core_70.rbf']);

    // The same for a row that is drawn already: its second scroll waits for a frame.
    rerender(<Section index={filesIndex} searchMatch={match(filesIndex, 'core_71.rbf', 2)} />);
    await drawFrame();
    await advance(5000);
    expect(scrolledTo.slice(2)).toEqual(['core_71.rbf']);
    await drawFrame();
    await advance(500);
    expect(scrolledTo.slice(2)).toEqual(['core_71.rbf', 'core_71.rbf']);
  });

  test('stops looking for its row once another jump follows it', async () => {
    const files = listed(80, (number) => `cores/core_${number}.rbf`);
    const { filesIndex } = await compared([database('old_db', files), database('new_db', files)]);
    const scrolledTo = recordScrolls();
    const scrolls = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    layOutList();
    vi.useFakeTimers();
    const { rerender } = render(<Section index={filesIndex} searchMatch={match(filesIndex, 'core_70.rbf', 1)} />);
    await advance(100);
    expect(scrolls).toHaveBeenCalledTimes(1);
    rerender(<Section index={filesIndex} searchMatch={match(filesIndex, 'core_02.rbf', 2)} />);
    await advance(3000);
    expect(scrolls).toHaveBeenCalledTimes(1);
    expect(scrolledTo).toEqual(['core_02.rbf', 'core_02.rbf']);
  });

  test('keeps the page from moving with the rows measured on its way, to a row that is drawn or not', async () => {
    const files = listed(800, (number) => `cores/core_${number}.rbf`);
    const { filesIndex } = await compared([database('old_db', files), database('new_db', files)]);
    layOutList();
    const moves = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    vi.useFakeTimers();
    const drawFrame = holdFrames();
    const { rerender } = render(<Section index={filesIndex} />);
    // Scrolls the page to `top`, where it draws rows it has not measured yet, above the screen too.
    const measureAt = async (top) => {
      scrollPageTo(top);
      await drawFrame();
      await drawFrame();
    };

    let token = 0;
    for (const [name, top] of [['core_01.rbf', 2500], ['core_70.rbf', 5000]]) {
      token += 1;
      rerender(<Section index={filesIndex} searchMatch={match(filesIndex, name, token)} />);
      await drawFrame();
      await advance(1);
      await measureAt(top);
      expect(moves, name).not.toHaveBeenCalled();
      // Until it is over.
      for (let frame = 0; frame < 6; frame += 1) {
        await drawFrame();
        await advance(500);
      }
      moves.mockClear();
    }
    await measureAt(50_000);
    expect(moves).toHaveBeenCalled();
  });

  test('under a dialog, a list is drawn where the page is, rows measured there leave it where it is, and a jump is where it is left', async () => {
    const files = listed(300, (number) => `cores/core_${number}.rbf`);
    const { filesIndex } = await compared([database('old_db', files), database('new_db', files)]);
    stubScroll();
    layOutList();
    vi.useFakeTimers();
    const drawFrame = holdFrames();
    const settle = async () => {
      for (let frame = 0; frame < 5; frame += 1) {
        await drawFrame();
        await advance(200);
      }
    };
    // Where the rows are on the screen, from their places in the list.
    const places = () =>
      [...document.querySelectorAll('.tree-root .tree-entry')].map((row) => [text(row.querySelector('h3')), Number.parseFloat(row.style.top) + Number.parseFloat(document.body.style.top)]);

    window.scrollTo(0, 5000);
    openDialog();
    const { rerender } = render(<Section index={filesIndex} />);
    // At once, before a frame.
    expect(list()).toContain('core_170.rbf');
    closeDialog();

    // The dialog opens once the page has drawn the rows it scrolled to, and before it measures them.
    window.scrollTo(0, 9000);
    window.dispatchEvent(new Event('scroll'));
    await drawFrame();
    openDialog();
    const firstOnScreen = places().findLast(([, top]) => top <= 0);
    await settle();
    // Those above the screen are 40px, and were estimated at more.
    expect(document.body.style.top).not.toBe('-9000px');
    expect(places()).toContainEqual(firstOnScreen);

    rerender(<Section index={filesIndex} searchMatch={match(filesIndex, 'core_90.rbf', 1)} />);
    await settle();
    expect(list()).not.toContain('core_90.rbf');
    closeDialog();
    window.dispatchEvent(new Event('scroll'));
    await drawFrame();
    expect(list()).toContain('core_90.rbf');
  });

  test('rows measured once the page has scrolled past them, but not drawn yet, keep it where it is', async () => {
    const files = listed(60, (number) => `cores/core_${number}.rbf`);
    const { filesIndex } = await compared([database('old_db', files), database('new_db', files)]);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(boxOf(0));
    const scrolls = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    const drawFrame = holdFrames();
    render(<Section index={filesIndex} />);
    // Scrolled a little, the page measures the rows it has drawn; far before it applies their heights.
    scrollPageTo(10);
    await drawFrame();
    const measured = list().length;
    expect(measured).toBeLessThan(30);
    vi.stubGlobal('scrollY', 3500);
    await drawFrame();
    // The rows drawn at the top, the folder estimated at 63px and its files at 74, are 40px each: those
    // on the screen now moved up by the difference.
    expect(scrolls.mock.calls).toEqual([[0, -(63 - 40 + (measured - 1) * (74 - 40))]]);
  });

  test('find-in-page highlights its text in the entries, not in the bars', async () => {
    const { filesIndex } = await compared([database('files_db', [...CORES, 'files.txt', ...BOTH]), database('new_db', BOTH)]);
    const highlights = new Map();
    vi.stubGlobal('CSS', { highlights });
    vi.stubGlobal('Highlight', class Highlight extends Array {});
    render(<Section index={filesIndex} searchQuery="files" />);
    expect(text(within(bar('10 files only in files_db').closest('.tree-entry')).getByText(/only in/))).toBe('only in files_db');
    const highlighted = [...highlights.get('search-match-all-files')].map((range) => range.startContainer.parentElement.closest('.tree-entry').querySelector('h3')?.textContent);
    expect(new Set(highlighted)).toEqual(new Set(['files.txt']));
  });
});
