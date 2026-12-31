import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EntryIcon, InfoIcon } from './ExplorerIcons.jsx';
import { explorerWindow, moveExplorerSelection, revealExplorerLine, splitNameEnd, splitTileName } from '../../lib/explorer.js';
import { formatBytes } from '../../lib/database.js';

/** @import { CSSProperties, KeyboardEvent, MouseEvent, ReactNode, RefObject } from 'react' */
/** @import { ExplorerEntry as Entry } from '../../lib/explorer.js' */

// The sizes app.css gives rows and icons (--explorer-row-height and the rest), as they are before
// the list can read them, and where nothing lays the page out (tests).
const DEFAULT_SIZES = { rowHeight: 40, tileWidth: 124, tileHeight: 128 };

/**
 * A folder's contents, as a list or as icons, in a box of its own that scrolls. Every row (or row
 * of icons) has one height, set in app.css, so only those in view are rendered, placed by their
 * index; the selected one is scrolled into view when it changes. Each icon is placed on its own,
 * so when the number of columns changes, the icons glide to their new places (app.css) rather than
 * jump. As the details come and go, the icons are laid out at once for the width the list will
 * have, so they glide there while the details slide, rather than follow the list's width frame by
 * frame.
 * @param {{
 *   entries: Entry[],
 *   folderPath: string,
 *   view: 'list' | 'icons',
 *   detailsOpen: boolean,
 *   label: string,
 *   selectedIndex: number,
 *   listboxRef: RefObject<HTMLDivElement | null>,
 *   onSelect: (index: number) => void,
 *   onActivate: (entry: Entry) => void,
 *   onClickEntry: (entry: Entry, event: MouseEvent) => void,
 *   onDoubleClickEntry: (entry: Entry) => void,
 *   onInfo: (entry: Entry) => void,
 * }} props
 */
export default function ExplorerItems({
  entries,
  folderPath,
  view,
  detailsOpen,
  label,
  selectedIndex,
  listboxRef,
  onSelect,
  onActivate,
  onClickEntry,
  onDoubleClickEntry,
  onInfo,
}) {
  const scrollRef = useRef(/** @type {HTMLDivElement | null} */ (null));
  const [box, setBox] = useState({ width: 0, height: 0, ...DEFAULT_SIZES });
  const [scrollTop, setScrollTop] = useState(0);
  // Whether the list has been laid out at its width: the icons glide only from then on, not from
  // where they are first drawn.
  const [settled, setSettled] = useState(false);
  const tileName = useTileNameLines(listboxRef, view, box.width);

  useLayoutEffect(() => {
    const element = /** @type {HTMLDivElement} */ (scrollRef.current);
    const main = /** @type {HTMLElement} */ (element.parentElement);
    const measure = () => {
      const style = getComputedStyle(element);
      // The width the list will have: the dialog's, less the details beside it while they are up,
      // and less a scroll bar.
      const details = detailsOpen ? readPixels(style, '--explorer-details-width', 0) : 0;
      const next = {
        width: Math.max(0, main.clientWidth - details - (element.offsetWidth - element.clientWidth)),
        height: element.clientHeight,
        rowHeight: readPixels(style, '--explorer-row-height', DEFAULT_SIZES.rowHeight),
        tileWidth: readPixels(style, '--explorer-tile-width', DEFAULT_SIZES.tileWidth),
        tileHeight: readPixels(style, '--explorer-tile-height', DEFAULT_SIZES.tileHeight),
      };
      setBox((current) => (/** @type {(keyof typeof next)[]} */ (Object.keys(next)).every((key) => current[key] === next[key]) ? current : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    observer.observe(element);
    return () => observer.disconnect();
  }, [detailsOpen]);

  useEffect(() => {
    if (settled || box.width <= 0) {
      return undefined;
    }

    const frame = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(frame);
  }, [settled, box.width]);

  const columns = view === 'icons' ? Math.max(1, Math.floor(box.width / box.tileWidth)) : 1;
  const lineHeight = view === 'icons' ? box.tileHeight : box.rowHeight;
  const lineCount = Math.ceil(entries.length / columns);

  // Another folder, or the other view, starts at the top.
  useLayoutEffect(() => {
    /** @type {HTMLDivElement} */ (scrollRef.current).scrollTop = 0;
    setScrollTop(0);
  }, [folderPath, view]);

  // The selected entry comes into view: chosen with the keyboard, or the folder just left.
  useLayoutEffect(() => {
    if (selectedIndex < 0) {
      return;
    }

    const element = /** @type {HTMLDivElement} */ (scrollRef.current);
    const top = revealExplorerLine({
      line: Math.floor(selectedIndex / columns),
      scrollTop: element.scrollTop,
      viewportHeight: box.height,
      lineHeight,
    });
    if (top !== null) {
      element.scrollTop = top;
      setScrollTop(element.scrollTop);
    }
  }, [selectedIndex, folderPath, view, columns, lineHeight, box.height]);

  const { start, end } = explorerWindow({ scrollTop, viewportHeight: box.height, lineHeight, lineCount });
  const selectedLine = selectedIndex >= 0 ? Math.floor(selectedIndex / columns) : -1;
  /** @param {KeyboardEvent} event */
  const handleKeyDown = (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }

    if (event.key === 'Enter') {
      if (selectedIndex >= 0) {
        event.preventDefault();
        onActivate(entries[selectedIndex]);
      }
      return;
    }

    const next = moveExplorerSelection(selectedIndex, event.key, entries.length, columns);
    if (next !== null) {
      event.preventDefault();
      onSelect(next);
    }
  };

  /**
   * @param {Entry} entry
   * @param {number} index
   * @param {CSSProperties} style
   */
  const renderEntry = (entry, index, style) => (
    <ExplorerEntry
      key={entry.path}
      entry={entry}
      index={index}
      count={entries.length}
      view={view}
      selected={index === selectedIndex}
      lines={view === 'icons' ? tileName(entry.name) : null}
      style={style}
      onClick={onClickEntry}
      onDoubleClick={onDoubleClickEntry}
      onInfo={onInfo}
    />
  );

  // Icons are centered in columns that share the box's width.
  const columnWidth = box.width > 0 ? box.width / columns : box.tileWidth;
  /** @type {ReactNode[]} */
  const lines = [];
  for (let line = start; line < end; line += 1) {
    if (view === 'icons') {
      for (let index = line * columns; index < Math.min((line + 1) * columns, entries.length); index += 1) {
        const left = Math.round((index % columns) * columnWidth + (columnWidth - box.tileWidth) / 2);
        lines.push(renderEntry(entries[index], index, { transform: `translate(${left}px, ${line * lineHeight}px)` }));
      }
    } else {
      lines.push(renderEntry(entries[line], line, { top: `${line * lineHeight}px` }));
    }
  }

  return (
    <div className="explorer-items" ref={scrollRef} onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}>
      <div
        ref={listboxRef}
        role="listbox"
        tabIndex={0}
        aria-label={label}
        aria-orientation={view === 'icons' ? 'horizontal' : 'vertical'}
        aria-activedescendant={selectedLine >= start && selectedLine < end ? entryId(selectedIndex) : undefined}
        className={`explorer-listbox ${view === 'icons' ? 'explorer-icons' : 'explorer-list'}${settled ? ' is-settled' : ''}`}
        style={{ height: `${lineCount * lineHeight}px` }}
        onKeyDown={handleKeyDown}
      >
        {lines}
      </div>
    </div>
  );
}

/** @param {number} index */
function entryId(index) {
  return `explorer-entry-${index}`;
}

/**
 * @param {CSSStyleDeclaration} style
 * @param {string} name
 * @param {number} fallback
 */
function readPixels(style, name, fallback) {
  const value = Number.parseFloat(style.getPropertyValue(name));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** A folder's size is what its files add up to; a file without a size shows none. @param {Entry} entry */
function entrySize(entry) {
  if (entry.kind === 'folder') {
    return entry.fileCount ? formatBytes(entry.sizeBytes) : '';
  }
  return entry.sizeBytes === null ? '' : formatBytes(entry.sizeBytes);
}

/**
 * @param {{
 *   entry: Entry,
 *   index: number,
 *   count: number,
 *   view: 'list' | 'icons',
 *   selected: boolean,
 *   lines: [string, string] | null,
 *   style?: CSSProperties,
 *   onClick: (entry: Entry, event: MouseEvent) => void,
 *   onDoubleClick: (entry: Entry) => void,
 *   onInfo: (entry: Entry) => void,
 * }} props
 */
function ExplorerEntry({ entry, index, count, view, selected, lines, style, onClick, onDoubleClick, onInfo }) {
  const isFolder = entry.kind === 'folder';
  const size = entrySize(entry);
  const versionCount = entry.kind === 'file' ? entry.versions.length : 0;
  const versions = versionCount > 1 ? `${versionCount} versions` : '';
  const description = [isFolder ? 'folder' : 'file', versions, size].filter(Boolean).join(', ');
  const className = [
    view === 'icons' ? 'explorer-tile' : 'explorer-row',
    isFolder ? 'is-folder' : 'is-file',
    selected ? 'is-selected' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      id={entryId(index)}
      role="option"
      aria-selected={selected}
      aria-label={`${entry.name}, ${description}`}
      aria-setsize={count}
      aria-posinset={index + 1}
      className={className}
      style={style}
      onClick={(event) => onClick(entry, event)}
      onDoubleClick={() => onDoubleClick(entry)}
    >
      <EntryIcon kind={entry.kind} large={view === 'icons'} />
      {view === 'icons' ? (
        <TileName name={entry.name} lines={lines} />
      ) : (
        <RowName name={entry.name} />
      )}
      {view === 'icons' ? (
        versions ? <span className="explorer-versions explorer-tile-versions">{versionCount}</span> : null
      ) : (
        <span className="explorer-meta">
          {versions ? <span className="explorer-versions">{versions}</span> : null}
          {size ? <span className="explorer-size">{size}</span> : null}
        </span>
      )}
      {isFolder ? (
        <button
          type="button"
          className="explorer-info-button"
          tabIndex={-1}
          aria-label={`Details of ${entry.name}`}
          onClick={(event) => {
            event.stopPropagation();
            onInfo(entry);
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <InfoIcon />
        </button>
      ) : null}
    </div>
  );
}

/** A row's name gives way from its start, so its end stays (see splitNameEnd). @param {{ name: string }} props */
function RowName({ name }) {
  const { start, end } = splitNameEnd(name);
  return (
    <span className="explorer-name" title={name}>
      {start ? <span className="explorer-name-start">{start}</span> : null}
      <span className="explorer-name-end">{end}</span>
    </span>
  );
}

/**
 * An icon's name, in two lines when it has them; until they are known, two lines cut at the end.
 * @param {{ name: string, lines: [string, string] | null }} props
 */
function TileName({ name, lines }) {
  return lines ? (
    <span className="explorer-tile-name" title={name}>
      <span>{lines[0]}</span>
      {lines[1] ? <span>{lines[1]}</span> : null}
    </span>
  ) : (
    <span className="explorer-tile-name is-clamped" title={name}>{name}</span>
  );
}

/**
 * Measures text as the icons' names are drawn, once the page has laid one out.
 * @type {OffscreenCanvasRenderingContext2D | null}
 */
let measureContext = null;
/** @type {Map<string, [string, string]>} */
const tileLineCache = new Map();

/**
 * @param {RefObject<HTMLDivElement | null>} listboxRef
 * @param {'list' | 'icons'} view
 * @param {number} width
 * @returns {(name: string) => [string, string] | null}
 */
function useTileNameLines(listboxRef, view, width) {
  const [text, setText] = useState(/** @type {{ font: string, width: number, fontsLoaded: number } | null} */ (null));
  const [fontsLoaded, setFontsLoaded] = useState(0);

  useEffect(() => {
    let active = true;
    document.fonts?.ready.then(() => {
      if (active) setFontsLoaded((count) => count + 1);
    });
    return () => {
      active = false;
    };
  }, []);

  useLayoutEffect(() => {
    if (view !== 'icons') {
      return;
    }

    const sample = listboxRef.current?.querySelector('.explorer-tile-name');
    if (!sample) {
      return;
    }

    const style = getComputedStyle(sample);
    const next = { font: style.font, width: Math.floor(sample.getBoundingClientRect().width) - 1, fontsLoaded };
    setText((current) =>
      current && current.font === next.font && current.width === next.width && current.fontsLoaded === next.fontsLoaded ? current : next,
    );
  }, [listboxRef, view, width, fontsLoaded]);

  return (name) => {
    if (!text || !text.font || text.width <= 0 || typeof OffscreenCanvas === 'undefined') {
      return null;
    }

    const key = `${text.font}|${text.width}|${text.fontsLoaded}|${name}`;
    if (!tileLineCache.has(key)) {
      measureContext ??= new OffscreenCanvas(1, 1).getContext('2d');
      if (!measureContext) {
        return null;
      }
      measureContext.font = text.font;
      if (tileLineCache.size > 5000) {
        tileLineCache.clear();
      }
      tileLineCache.set(
        key,
        splitTileName(name, text.width, (part) => /** @type {OffscreenCanvasRenderingContext2D} */ (measureContext).measureText(part).width),
      );
    }
    return /** @type {[string, string]} */ (tileLineCache.get(key));
  };
}
