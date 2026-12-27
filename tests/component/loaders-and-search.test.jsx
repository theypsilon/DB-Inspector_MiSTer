import { createRef } from 'react';
import { describe, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import SourceLoaders from '../../src/components/SourceLoaders.jsx';
import { readUploadSource } from '../../src/lib/uploads.js';
import ChoicePanel from '../../src/components/ChoicePanel.jsx';
import ErrorPanel from '../../src/components/ErrorPanel.jsx';
import FindBar from '../../src/components/FindBar.jsx';
import { text } from './support.js';

function renderLoaders(props = {}) {
  const handlers = {
    onFilesChosen: vi.fn(),
    onRemoveUpload: vi.fn(),
    onClearUploads: vi.fn(),
    onOpenUploads: vi.fn(),
    onDatabaseUrlChange: vi.fn(),
    onFetchSubmit: vi.fn((event) => event.preventDefault()),
    onBrowseCatalog: vi.fn(),
  };
  const fileInputRef = createRef();
  const { rerender } = render(
    <SourceLoaders
      dropzone={{ isDragActive: false, isDropPulseActive: false, dropzoneProps: {} }}
      fileInputRef={fileInputRef}
      databaseUrl=""
      catalogReady
      catalogCount={165}
      catalogStatus="ready"
      catalogError=""
      {...handlers}
      {...props}
    />,
  );
  return { ...handlers, fileInputRef, rerenderWith: rerender, user: userEvent.setup() };
}

// The loaders with uploads waiting in the Upload card, rendered again with others by `rerender`.
function renderStaged(uploads) {
  const result = renderLoaders({ uploads });
  const { onFilesChosen, onRemoveUpload, onClearUploads, onOpenUploads, onDatabaseUrlChange, onFetchSubmit, onBrowseCatalog, fileInputRef } = result;
  const handlers = { onFilesChosen, onRemoveUpload, onClearUploads, onOpenUploads, onDatabaseUrlChange, onFetchSubmit, onBrowseCatalog };
  return {
    ...result,
    rerender: (next) =>
      result.rerenderWith(
        <SourceLoaders
          dropzone={{ isDragActive: false, isDropPulseActive: false, dropzoneProps: {} }}
          fileInputRef={fileInputRef}
          databaseUrl=""
          catalogReady
          catalogCount={165}
          catalogStatus="ready"
          catalogError=""
          uploads={next}
          {...handlers}
        />,
      ),
  };
}

describe('the ways to open a database', () => {
  test('uploads take one or several chosen files, and folders only by dropping', async () => {
    const { user, fileInputRef, onFilesChosen } = renderLoaders();
    const input = document.querySelector('#database-file-input');
    expect(input.multiple).toBe(true);
    expect(document.querySelector('input[webkitdirectory]')).toBeNull();
    expect(screen.queryByRole('button', { name: /choose a folder/i })).toBeNull();
    expect(text(document.querySelector('.dropzone'))).toContain('Drop files and whole folders, as many times as you need, then open them together.');
    expect(document.querySelector('.staged-uploads')).toBeNull();

    // The button chooses files, and so does a click on the area that takes drops.
    const clicked = vi.spyOn(fileInputRef.current, 'click');
    await user.click(screen.getByRole('button', { name: 'Choose files' }));
    expect(clicked).toHaveBeenCalledTimes(1);
    await user.click(screen.getByText('Drop files or folders here'));
    expect(clicked).toHaveBeenCalledTimes(2);

    const files = [new File(['{}'], 'a.json'), new File(['{}'], 'b.json')];
    await user.upload(input, files);
    expect(onFilesChosen).toHaveBeenCalledWith(files);
    // The input is emptied, so the same files can be chosen again.
    expect(input.value).toBe('');
  });

  test('chosen and dropped files wait in the card, each with a bar that fills as it is read, until Open opens them', async () => {
    const database = (dbId) => JSON.stringify({ db_id: dbId, timestamp: 1, files: {}, folders: {} });
    const done = async (id, name, content) => {
      const result = await readUploadSource({ kind: 'file', name, file: new File([content], name) });
      return { id, kind: 'file', name, phase: 'done', visited: 0, read: result.size, total: result.size, files: 1, result };
    };
    const alpha = await done(1, 'alpha.json', database('alpha'));
    const reading = { id: 2, kind: 'file', name: 'big.json.zip', phase: 'reading', visited: 0, read: 1536, total: 4096, files: 1, result: null };
    const folder = { id: 3, kind: 'folder', name: 'more', phase: 'listing', visited: 40, read: 0, total: 0, files: 0, result: null };
    const { user, fileInputRef, onRemoveUpload, onClearUploads, onOpenUploads, rerender } = renderStaged([alpha, reading, folder]);

    // The area that takes drops asks for more, and the card stops stretching its neighbours.
    expect(screen.getByText('Drop more files or folders here')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Choose files' })).toBeNull();
    expect(document.querySelector('.loader-grid').classList.contains('loader-grid-staging')).toBe(true);

    const list = screen.getByRole('list', { name: 'Files and folders to open' });
    const rows = within(list).getAllByRole('listitem');
    // One line each: its icon (named for screen readers), name, size and status, the status's whole
    // sentence in its tooltip.
    expect(rows.map((row) => [...row.querySelectorAll('.sr-only, .staged-upload-name, .staged-upload-size, .staged-upload-status')].map(text))).toEqual([
      ['File', 'alpha.json', `${alpha.result.size} B`, '1 database'],
      ['File', 'big.json.zip', '4.0 KB', 'Reading… 37%'],
      ['Folder', 'more', '40 files', 'Looking inside…'],
    ]);
    expect(rows.map((row) => row.querySelector('.explorer-entry-icon').classList[1])).toEqual(['explorer-file-icon', 'explorer-file-icon', 'explorer-folder-icon']);
    expect(rows.map((row) => row.querySelector('.staged-upload-status').getAttribute('title'))).toEqual([
      '1 database',
      'Reading… 37%',
      'Looking for the files in the folder that can hold databases',
    ]);
    // A read item's bar fades away (its class), and screen readers hear only the bars of items being read.
    expect(rows.map((row) => row.className)).toEqual(['staged-upload staged-upload-ok staged-upload-done', 'staged-upload staged-upload-busy', 'staged-upload staged-upload-busy']);
    expect(within(list).getAllByRole('progressbar').map((bar) => bar.getAttribute('aria-label'))).toEqual(['Reading big.json.zip', 'Reading more']);
    const bars = within(list).getAllByRole('progressbar', { hidden: true });
    expect(bars.map((bar) => [bar.getAttribute('aria-label'), bar.getAttribute('aria-valuenow'), bar.hasAttribute('data-indeterminate')])).toEqual([
      ['Reading alpha.json', '100', false],
      ['Reading big.json.zip', '37', false],
      ['Reading more', null, true],
    ]);
    expect(bars[1].querySelector('.staged-upload-fill').style.getPropertyValue('--progress')).toBe('0.37');
    expect(text(document.querySelector('.staged-uploads > .sr-only'))).toBe('Reading 2 items…');

    // Nothing opens while items are read; each can be removed, all cleared, and more added.
    const open = screen.getByRole('button', { name: 'Reading files…' });
    expect(open.disabled).toBe(true);
    await user.click(within(rows[1]).getByRole('button', { name: 'Remove big.json.zip' }));
    expect(onRemoveUpload).toHaveBeenCalledWith(2);
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClearUploads).toHaveBeenCalledTimes(1);
    const clicked = vi.spyOn(fileInputRef.current, 'click');
    await user.click(screen.getByRole('button', { name: 'Add files' }));
    expect(clicked).toHaveBeenCalledTimes(1);

    // Read, Open says what it opens.
    rerender([alpha, await done(4, 'beta.json', database('beta'))]);
    expect(text(document.querySelector('.staged-uploads > .sr-only'))).toBe('2 databases in 2 items, ready to open.');
    await user.click(screen.getByRole('button', { name: 'Open 2 databases…' }));
    expect(onOpenUploads).toHaveBeenCalledTimes(1);
  });

  test('two databases read in the Upload card can be compared from it', async () => {
    const done = async (id, dbId) => {
      const name = `${dbId}.json`;
      const result = await readUploadSource({ kind: 'file', name, file: new File([JSON.stringify({ db_id: dbId, timestamp: 1, files: {}, folders: {} })], name) });
      return { id, kind: 'file', name, phase: 'done', visited: 0, read: result.size, total: result.size, files: 1, result };
    };
    const [alpha, beta] = await Promise.all([done(1, 'alpha'), done(2, 'beta')]);
    const onCompareUploads = vi.fn();
    const { user, onOpenUploads } = renderLoaders({ uploads: [alpha, beta], onCompareUploads });
    await user.click(screen.getByRole('button', { name: 'Compare the two databases' }));
    expect([onCompareUploads.mock.calls.length, onOpenUploads.mock.calls.length]).toEqual([1, 0]);
    cleanup();

    renderLoaders({ uploads: [alpha], onCompareUploads });
    expect(screen.queryByRole('button', { name: /^Compare/ })).toBeNull();
    cleanup();

    // As many as can be compared.
    const gamma = await done(3, 'gamma');
    renderLoaders({ uploads: [alpha, beta, gamma], maxCompared: 3, onCompareUploads });
    expect(screen.getByRole('button', { name: 'Compare the 3 databases' })).toBeTruthy();
  });

  test('removing an item gives the focus to the one in its place, and once none is left, to Choose files', async () => {
    const item = (id, name) => ({ id, kind: 'file', name, phase: 'waiting', visited: 0, read: 0, total: 0, files: 0, result: null });
    const [a, b, c] = [item(1, 'a.json'), item(2, 'b.json'), item(3, 'c.json')];
    const { user, onRemoveUpload, rerender } = renderStaged([a, b, c]);

    await user.click(screen.getByRole('button', { name: 'Remove b.json' }));
    expect(onRemoveUpload).toHaveBeenCalledWith(2);
    rerender([a, c]);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove c.json' }));
    await user.click(screen.getByRole('button', { name: 'Remove c.json' }));
    rerender([a]);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove a.json' }));
    await user.click(screen.getByRole('button', { name: 'Remove a.json' }));
    rerender([]);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Choose files' }));
  });

  test('Fetch takes the URL typed in its box', async () => {
    const { user, onDatabaseUrlChange, onFetchSubmit } = renderLoaders({ databaseUrl: 'https://example.com/db.json' });
    expect(screen.getByLabelText('URL').value).toBe('https://example.com/db.json');
    await user.type(screen.getByLabelText('URL'), '!');
    expect(onDatabaseUrlChange).toHaveBeenLastCalledWith('https://example.com/db.json!');
    await user.click(screen.getByRole('button', { name: 'Fetch database' }));
    expect(onFetchSubmit).toHaveBeenCalledTimes(1);
  });

  test('the catalog says how many entries it has, or that it is unavailable', async () => {
    const { user, onBrowseCatalog } = renderLoaders();
    expect(screen.getByText('165 entries available')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Browse catalog' }));
    expect(onBrowseCatalog).toHaveBeenCalledTimes(1);
  });

  test('a catalog that failed to load cannot be browsed', () => {
    renderLoaders({ catalogReady: false, catalogStatus: 'error', catalogError: 'Request failed.' });
    expect(screen.getByRole('button', { name: 'Browse catalog' }).disabled).toBe(true);
    expect(screen.getByText('Catalog unavailable')).toBeTruthy();
    expect(screen.getByText('Request failed.')).toBeTruthy();
  });

  test('a list or upload waiting to be chosen from can be browsed again', async () => {
    const onBrowseEntries = vi.fn();
    render(<ChoicePanel choice={{ panelLabel: 'Database List', description: 'https://example.com/list.ini contains 2 entries.' }} onBrowseEntries={onBrowseEntries} />);
    expect(screen.getByText('https://example.com/list.ini contains 2 entries. Choose the ones you want to open.')).toBeTruthy();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Browse entries' }));
    expect(onBrowseEntries).toHaveBeenCalledTimes(1);
  });
});

describe('what went wrong opening a source', () => {
  const RELEASE_URL = 'https://github.com/giancarloerra/Degauss/releases/latest/download/degauss.json.zip';

  test('a GitHub release download the page cannot read gets a link to download it', () => {
    const message = `GitHub does not let websites read release downloads, so ${RELEASE_URL} cannot be opened in the browser. Download degauss.json.zip and drag it into Upload to inspect it.`;
    render(<ErrorPanel message={message} />);

    expect(text(document.querySelector('.status.error'))).toBe(message);
    const link = screen.getByRole('link', { name: 'Download degauss.json.zip' });
    expect(link.getAttribute('href')).toBe(RELEASE_URL);
    expect(link.getAttribute('target')).toBe('_blank');
  });

  test('other errors only say what went wrong', () => {
    render(<ErrorPanel message="Could not open https://example.com/db.json in the browser. The website may block direct access or be temporarily unavailable." />);
    expect(text(document.querySelector('.status.error'))).toContain('Could not open https://example.com/db.json');
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('the find bar', () => {
  function renderFindBar(props = {}) {
    const handlers = { onQueryChange: vi.fn(), onNext: vi.fn(), onPrev: vi.fn(), onJumpTo: vi.fn(), onClose: vi.fn() };
    render(<FindBar query="ess" focusToken={1} currentIndex={0} totalMatches={3} {...handlers} {...props} />);
    return { ...handlers, user: userEvent.setup(), input: screen.getByLabelText('Search text') };
  }

  test('counts the matches and moves through them with Enter, Shift+Enter and its buttons', async () => {
    const { user, input, onNext, onPrev, onQueryChange } = renderFindBar();
    expect(screen.getByRole('search', { name: 'Find in tree' })).toBeTruthy();
    expect(document.activeElement).toBe(input);
    expect(text(document.querySelector('.find-bar-count'))).toBe('1 of 3');

    await user.keyboard('{Enter}');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    await user.click(screen.getByRole('button', { name: 'Next match' }));
    await user.click(screen.getByRole('button', { name: 'Previous match' }));
    expect(onNext).toHaveBeenCalledTimes(2);
    expect(onPrev).toHaveBeenCalledTimes(2);

    await user.type(input, 'e');
    expect(onQueryChange).toHaveBeenLastCalledWith('esse');
  });

  test('Escape and the close button close it', async () => {
    const { user, onClose } = renderFindBar();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Close search' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test('the count can be edited to jump to a match', async () => {
    const { user, onJumpTo } = renderFindBar();
    await user.click(document.querySelector('.find-bar-count'));
    const jump = await screen.findByLabelText('Jump to match number');
    fireEvent.change(jump, { target: { value: '3' } });
    fireEvent.keyDown(jump, { key: 'Enter' });
    expect(onJumpTo).toHaveBeenCalledWith(3);
  });

  test('without matches, the count shows none and the arrows are off', () => {
    renderFindBar({ totalMatches: 0 });
    expect(text(document.querySelector('.find-bar-count'))).toBe('0 of 0');
    expect(screen.getByRole('button', { name: 'Next match' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Previous match' }).disabled).toBe(true);
  });
});
