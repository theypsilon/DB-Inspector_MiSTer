import { Inflate, deflateSync } from 'fflate';

/** @import { CompareMode } from './compare.js' */
/** @import { FilterValue } from './filterDefaults.js' */
/** @import { EntryRow } from './treeIndex.js' */

// The page's link: what is open and how it is shown, kept after the # of the address so it never
// reaches the server. It is &-separated key=value pairs, read as a query string is (+ is a space,
// %XX an escape), and written in this order:
//
// - db=<url>: a database, one per database, in the order they were opened. A single one is shown
//   alone, unless the link gives it its own filter (see isCombinedLink). A link written by hand can
//   name a database of the catalog by its db_id instead (see isLinkedDbId); the page writes URLs.
// - compare: the link is Compare's, not the inspector's. Its databases are compared, showing only what
//   differs; or, of what they have in common, only what is modified with compare=modified (or only its files
//   with compare=modified-files, or its folders with compare=modified-folders), or only what is the same with
//   compare=same; or everything with compare=all. With compare=choose they are still being chosen, as they
//   always are with fewer than two: `compare` alone opens Compare with none.
// - filter=<terms>: FILTER of a database shown alone, or the shared ([mister]) filter of combined
//   databases. Without it defaults apply; empty, nothing is filtered. Compared databases have only
//   this filter, and without it nothing is filtered.
// - filter.<db_id>=<terms>: a combined database's own filter.
// - detailed: details are shown.
// - at=<anchor>: a row (see buildNodeAnchor), a section (filter, files, issues...), `install`, the
//   install dialog of a database shown alone, the explorer (see buildExplorerAnchor), or the filter
//   terms (see buildTermsAnchor).
//
// When the whole address would be longer than LINK_READABLE_MAX characters, the keys before `at`
// are packed into z=<data>: their text, deflated, in base64url. Unknown keys are ignored. Only %,
// &, +, =, #, whitespace, control and non-ASCII characters are escaped, and those that browsers
// escape in an address themselves (" < > `).

export const LINK_READABLE_MAX = 2000;
// How long packed keys can be once unpacked; a link that unpacks to more is damaged.
const UNPACKED_MAX_BYTES = 1 << 20;
const DAMAGED_LINK_MESSAGE = 'This link is damaged, so what it names could not be opened.';
/** @type {Readonly<FilterValue>} */
const UNSET = Object.freeze({ isSet: false, value: '' });
const OWN_FILTER_KEY = 'filter.';
/** The values of `compare`, but for what differs, which needs none. @type {(CompareMode | 'choose')[]} */
const COMPARE_VALUES = ['modified', 'modified-files', 'modified-folders', 'same', 'all', 'choose'];

/**
 * @typedef {object} Link
 * @property {string[]} databases The URLs of its databases.
 * @property {CompareMode | 'choose' | null} compare What Compare shows of its databases, or that they are still being
 *   chosen; null in the inspector's links.
 * @property {FilterValue} filter
 * @property {Record<string, string>} overrides Own filters, by db_id.
 * @property {boolean} detailed
 * @property {string} at The anchor, or ''.
 */

/** A key of a link's text, and its value: null for a flag, written as its key alone. @typedef {[string, string | null]} LinkPair */

/** The link of the page with nothing open. @type {Readonly<Link>} */
export const EMPTY_LINK = Object.freeze({ databases: [], compare: null, filter: UNSET, overrides: {}, detailed: false, at: '' });

/**
 * Reads a link's text after #. `error` tells why part of it could not be read.
 * @param {string} fragment
 * @returns {Link & { error: string }}
 */
export function parseLink(fragment) {
  const link = { ...EMPTY_LINK, databases: [], overrides: {}, error: '' };
  readPairs(link, new URLSearchParams(fragment), { packed: false });
  return link;
}

/**
 * @param {Link & { error: string }} link
 * @param {URLSearchParams} pairs
 * @param {{ packed: boolean }} options
 */
function readPairs(link, pairs, { packed }) {
  for (const [key, value] of pairs) {
    if (key === 'db') {
      if (value) {
        link.databases.push(value);
      }
    } else if (key === 'compare') {
      link.compare = COMPARE_VALUES.find((known) => known === value) ?? 'differences';
    } else if (key === 'filter') {
      link.filter = { isSet: true, value };
    } else if (key.startsWith(OWN_FILTER_KEY) && key.length > OWN_FILTER_KEY.length) {
      link.overrides[key.slice(OWN_FILTER_KEY.length)] = value;
    } else if (key === 'detailed') {
      link.detailed = true;
    } else if (key === 'at') {
      link.at = value;
    } else if (key === 'z' && !packed) {
      // Packed keys read as if they were written in its place.
      let unpacked;
      try {
        unpacked = unpack(value);
      } catch {
        link.error = DAMAGED_LINK_MESSAGE;
        continue;
      }
      readPairs(link, new URLSearchParams(unpacked), { packed: true });
    }
  }
}

/**
 * A link's text after #, readable while the whole address is at most LINK_READABLE_MAX characters
 * long, else packed. `base` is the address before the #.
 * @param {Link} link
 * @param {string} [base]
 */
export function formatLink(link, base = '') {
  const readable = readableText(link);
  if (base.length + 1 + readable.length <= LINK_READABLE_MAX) {
    return readable;
  }

  const packed = formatPairs([['z', pack(formatPairs(statePairs(link)))], ...anchorPairs(link)]);
  return packed.length < readable.length ? packed : readable;
}

/** The readable text says everything a link says, the same way each time. @param {Link} link */
function readableText(link) {
  return formatPairs([...statePairs(link), ...anchorPairs(link)]);
}

/** Whether two links say the same. @param {Link} left @param {Link} right */
export function isSameLink(left, right) {
  return readableText(left) === readableText(right);
}

/**
 * @param {Link} link
 * @returns {LinkPair[]}
 */
function statePairs(link) {
  return /** @type {LinkPair[]} */ ([
    ...link.databases.map((url) => ['db', url]),
    ...(link.compare ? [['compare', link.compare === 'differences' ? null : link.compare]] : []),
    ...(link.filter.isSet ? [['filter', link.filter.value]] : []),
    ...Object.entries(link.overrides).map(([dbId, value]) => [`${OWN_FILTER_KEY}${dbId}`, value]),
    ...(link.detailed ? [['detailed', null]] : []),
  ]);
}

/**
 * @param {Link} link
 * @returns {LinkPair[]}
 */
function anchorPairs(link) {
  return link.at ? [['at', link.at]] : [];
}

/** Pairs whose value is null are flags: written as their key alone. @param {LinkPair[]} pairs */
function formatPairs(pairs) {
  return pairs
    .map(([key, value]) => (value === null ? escapeLinkText(key) : `${escapeLinkText(key)}=${escapeLinkText(value)}`))
    .join('&');
}

// What is written as it is: printable ASCII, but " # % & + < = > and `.
const ESCAPED_CHARACTER = /[^!$'()*,\-./0-9:;?@A-Z[\\\]^_a-z{|}~]/gu;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** @param {string | null} text */
function escapeLinkText(text) {
  return String(text)
    .replace(LONE_SURROGATE, '\uFFFD')
    .replace(ESCAPED_CHARACTER, (character) => (character === ' ' ? '+' : encodeURIComponent(character)));
}

/** @param {string} text */
function pack(text) {
  const bytes = deflateSync(new TextEncoder().encode(text), { level: 9 });
  let binary = '';
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/** Throws when the data is not packed keys, or unpacks to more than UNPACKED_MAX_BYTES. @param {string} data */
function unpack(data) {
  const base64 = data.replaceAll('-', '+').replaceAll('_', '/');
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  /** @type {Uint8Array[]} */
  const chunks = [];
  let size = 0;
  const inflater = new Inflate((chunk) => {
    size += chunk.length;
    if (size > UNPACKED_MAX_BYTES) {
      throw new RangeError('The packed keys are too long.');
    }
    chunks.push(chunk);
  });
  // A little at a time, so data that unpacks to too much stops early.
  for (let start = 0; start < bytes.length; start += 1024) {
    inflater.push(bytes.subarray(start, start + 1024), start + 1024 >= bytes.length);
  }

  const unpacked = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    unpacked.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(unpacked);
}

/** @returns {Link & { error: string }} */
export function readLink() {
  return parseLink(typeof window === 'undefined' ? '' : window.location.hash.slice(1));
}

/**
 * Whether one of the inspector's links names combined databases: several, or one with its own filter,
 * which is how the only one of combined databases that can be shared keeps the filter it had among
 * the others.
 * @param {Pick<Link, 'databases' | 'overrides'>} link
 */
export function isCombinedLink(link) {
  return link.databases.length > 1 || (link.databases.length === 1 && Object.keys(link.overrides).length > 0);
}

/**
 * The database a link shows alone in the inspector, or ''.
 * @param {Pick<Link, 'databases' | 'compare' | 'overrides'>} link
 */
export function linkedDatabaseUrl(link) {
  return link.compare || isCombinedLink(link) ? '' : link.databases[0] ?? '';
}

/**
 * Whether a link's `db` names a database by its db_id (#db=jtcores) rather than by its URL: any
 * value that is not a web address does.
 * @param {string | undefined} value
 */
export function isLinkedDbId(value) {
  try {
    const { protocol } = new URL(/** @type {string} */ (value));
    return protocol !== 'http:' && protocol !== 'https:';
  } catch {
    return true;
  }
}

/** The page's address with `link`; other addresses than the app's keep their query. @param {Link} link */
function linkPath(link) {
  const base = window.location.pathname + window.location.search;
  const fragment = formatLink(link, window.location.origin + base);
  return fragment ? `${base}#${fragment}` : base;
}

/**
 * The page's link with `changes`, as a full address (the install dialog's link).
 * @param {Partial<Link>} changes
 */
export function buildLinkUrl(changes) {
  if (typeof window === 'undefined') {
    return '';
  }

  return window.location.origin + linkPath({ ...readLink(), ...changes });
}

/** @type {Set<(link: Link) => void>} */
const linkListeners = new Set();

/**
 * Calls `listener` with the page's link each time the page changes it.
 * @param {(link: Link) => void} listener
 * @returns {() => void} what stops it
 */
export function onLinkWritten(listener) {
  linkListeners.add(listener);
  return () => void linkListeners.delete(listener);
}

/**
 * Changes the page's link, in a new history entry with `pushHistory`, when that changes what it
 * says. A damaged link is replaced.
 * @param {Partial<Link>} changes
 * @param {{ pushHistory?: boolean }} [options]
 */
function writeLink(changes, { pushHistory = false } = {}) {
  if (typeof window === 'undefined') {
    return;
  }

  const { error, ...current } = readLink();
  const next = { ...current, ...changes };
  if (!error && isSameLink(next, current)) {
    return;
  }

  if (pushHistory) {
    window.history.pushState(null, '', linkPath(next));
  } else {
    window.history.replaceState(null, '', linkPath(next));
  }
  for (const listener of linkListeners) {
    listener(next);
  }
}

// Puts another link in place of the page's, in a new history entry: that of the tool the page goes to,
// or of one that starts over.
/** @param {Partial<Link>} link What it says; the rest is as in EMPTY_LINK. */
export function pushLink(link) {
  writeLink({ ...EMPTY_LINK, ...link }, { pushHistory: true });
}

/**
 * Names one database, shown alone in the inspector, or none. It replaces combined databases and their
 * own filters, and keeps FILTER unless `preserveFilter` is false.
 * @param {string} url
 * @param {{ pushHistory?: boolean, preserveFilter?: boolean }} [options]
 */
export function writeLinkDatabase(url, { pushHistory = false, preserveFilter = true } = {}) {
  writeLink(
    { databases: url ? [url] : [], compare: null, overrides: {}, ...(preserveFilter ? {} : { filter: UNSET }) },
    { pushHistory },
  );
}

/**
 * Replaces the link's databases and nothing else, in place: the URLs of the db_ids it named.
 * @param {string[]} databases
 */
export function writeLinkDatabases(databases) {
  writeLink({ databases });
}

/**
 * @param {string} value
 * @param {{ isPresent?: boolean }} [options]
 */
export function writeLinkFilter(value, { isPresent = true } = {}) {
  writeLink({ filter: isPresent ? { isSet: true, value } : UNSET });
}

/** @typedef {Pick<Link, 'databases' | 'filter' | 'overrides'> & { compare?: Link['compare'] }} LinkSession */

/**
 * Names combined databases (see buildCombinedLink), or, with `compare`, those of Compare (see
 * buildComparisonLink and buildChooserLink).
 * @param {LinkSession} session
 * @param {{ pushHistory?: boolean }} [options]
 */
export function writeLinkSession({ databases, compare = null, filter, overrides }, { pushHistory = false } = {}) {
  writeLink({ databases, compare, filter, overrides }, { pushHistory });
}

/** @param {boolean} detailed */
export function writeLinkDetailed(detailed) {
  writeLink({ detailed });
}

/** @param {string} at */
export function writeLinkAnchor(at) {
  writeLink({ at });
}

// Loads the page again at its address without a link: the start page, with nothing loaded. Leaving
// a link, it is a new history entry, so Back opens the link again.
export function openStartPage() {
  window.location.assign(window.location.pathname + window.location.search);
}

// Links from before the # named their database in ?database-url=<url>. They open as #db=<url>;
// nothing else of them is read.
export function rewriteOldLink() {
  if (typeof window === 'undefined') {
    return;
  }

  const url = new URLSearchParams(window.location.search).get('database-url');
  if (url) {
    const { pathname } = window.location;
    const link = { ...EMPTY_LINK, databases: [url] };
    window.history.replaceState(null, '', `${pathname}#${formatLink(link, window.location.origin + pathname)}`);
  }
}

/**
 * Row anchors: files:<path>, folders:<path>, archives:<id>, archives:<id>:files:<path>,
 * archives:<id>:folders:<path>, and collisions:<path>. Combined databases put the database of an
 * archive before its id: archives:<db_id>:<id>. Returns null for rows without one.
 * @param {EntryRow} row
 */
export function buildNodeAnchor(row) {
  const id = row.id;
  if (row.type === 'archive') {
    const [, dbId, archiveId] = /** @type {RegExpMatchArray} */ (id.match(/^archive(?:\[([^\]]*)\])?:(.+)/));
    return `archives:${archiveScope(dbId)}${archiveId}`;
  }

  const archiveFileMatch = id.match(/^archive(?:\[([^\]]*)\])?:([^:]+):file:(.+)/);
  if (archiveFileMatch) {
    const [, dbId, archiveId, path] = archiveFileMatch;
    return `archives:${archiveScope(dbId)}${archiveId}:files:${path}`;
  }

  const archiveFolderMatch = id.match(/^archive(?:\[([^\]]*)\])?:([^:]+):(?:folder|missingfolder):(.+)/);
  if (archiveFolderMatch) {
    const [, dbId, archiveId, path] = archiveFolderMatch;
    return `archives:${archiveScope(dbId)}${archiveId}:folders:${path}`;
  }

  // A collided path's versions share their path's anchor.
  const collisionMatch = id.match(/^collision(?:-version:\d+)?:(.+)/);
  if (collisionMatch) {
    return `collisions:${collisionMatch[1]}`;
  }

  const fileMatch = id.match(/^database:file:(.+)/);
  if (fileMatch) {
    return `files:${fileMatch[1]}`;
  }

  const folderMatch = id.match(/^database:(?:folder|missingfolder):(.+)/);
  if (folderMatch) {
    return `folders:${folderMatch[1]}`;
  }

  return null;
}

/** @param {string | undefined} dbId */
function archiveScope(dbId) {
  return dbId === undefined ? '' : `${dbId}:`;
}

// The explorer's anchor: `explorer` opens it at the SD card, and explorer:<path> in the folder at
// that path, or, for a file, in its folder with the file's details shown.
const EXPLORER_ANCHOR = 'explorer';

/** @param {string} path A folder's or file's path, or '' for the SD card. */
export function buildExplorerAnchor(path) {
  return path ? `${EXPLORER_ANCHOR}:${path}` : EXPLORER_ANCHOR;
}

/**
 * The path an explorer anchor names ('' for the SD card), or null when `at` names something else.
 * @param {string} at
 */
export function parseExplorerAnchor(at) {
  if (at === EXPLORER_ANCHOR) {
    return '';
  }

  return at.startsWith(`${EXPLORER_ANCHOR}:`) ? at.slice(EXPLORER_ANCHOR.length + 1).replace(/\/+$/, '') : null;
}

// The filter terms' anchor: `terms` opens the terms of FILTER (or of the shared filter of combined
// databases), and terms:<db_id> those of a combined database's own filter; either can end with
// ?<search>, the dialog's search. Everything after the first ? is the search, so a search can hold
// one, and a db_id cannot. `tags`, the anchor of the section that listed the terms before, opens
// them as `terms` does.
const TERMS_ANCHOR = 'terms';
const OLD_TERMS_ANCHOR = 'tags';

/**
 * @param {string | null} [dbId] A combined database whose own filter's terms are open.
 * @param {string} [search] What the dialog's search box holds.
 */
export function buildTermsAnchor(dbId = null, search = '') {
  const query = search.trim();
  return `${TERMS_ANCHOR}${dbId === null ? '' : `:${dbId}`}${query ? `?${query}` : ''}`;
}

/**
 * What a terms anchor names: the database whose own filter's terms are open (null for FILTER's) and
 * the search, as { dbId, search }; or null when `at` names something else.
 * @param {string} at
 */
export function parseTermsAnchor(at) {
  if (at === OLD_TERMS_ANCHOR) {
    return { dbId: null, search: '' };
  }
  if (!at.startsWith(TERMS_ANCHOR)) {
    return null;
  }

  const rest = at.slice(TERMS_ANCHOR.length);
  const searchStart = rest.indexOf('?');
  const target = searchStart < 0 ? rest : rest.slice(0, searchStart);
  const search = searchStart < 0 ? '' : rest.slice(searchStart + 1);
  if (target === '') {
    return { dbId: null, search };
  }
  return target.startsWith(':') && target.length > 1 ? { dbId: target.slice(1), search } : null;
}

/** @typedef {{ section: 'filesystem' | 'archives' | 'collisions', rowId: string, altRowId?: string }} NodeAnchor */

/**
 * The row an anchor names: { section, rowId, altRowId? }, or null when it names none. `dbIds` are
 * the db_ids of combined databases, which archive anchors start with; null for a database alone.
 * @param {string} at
 * @param {string[] | null} [dbIds]
 * @returns {NodeAnchor | null}
 */
export function parseNodeAnchor(at, dbIds = null) {
  const filesMatch = at.match(/^files:(.+)/);
  if (filesMatch) {
    return { section: 'filesystem', rowId: `database:file:${filesMatch[1]}` };
  }

  const foldersMatch = at.match(/^folders:(.+)/);
  if (foldersMatch) {
    const path = foldersMatch[1];
    return { section: 'filesystem', rowId: `database:folder:${path}`, altRowId: `database:missingfolder:${path}` };
  }

  const collisionMatch = at.match(/^collisions:(.+)/);
  if (collisionMatch) {
    return { section: 'collisions', rowId: `collision:${collisionMatch[1]}` };
  }

  if (!at.startsWith('archives:')) {
    return null;
  }

  let rest = at.slice('archives:'.length);
  let scope = '';
  if (dbIds) {
    // The longest db_id that fits, as db_ids can hold a colon.
    const dbId = dbIds
      .filter((candidate) => rest.startsWith(`${candidate}:`))
      .reduce(
        (longest, candidate) => (longest === null || candidate.length > longest.length ? candidate : longest),
        /** @type {string | null} */ (null),
      );
    if (dbId === null) {
      return null;
    }

    scope = `[${dbId}]`;
    rest = rest.slice(dbId.length + 1);
  }

  const archiveFileMatch = rest.match(/^([^:]+):files:(.+)/);
  if (archiveFileMatch) {
    const [, archiveId, path] = archiveFileMatch;
    return { section: 'archives', rowId: `archive${scope}:${archiveId}:file:${path}` };
  }

  const archiveFolderMatch = rest.match(/^([^:]+):folders:(.+)/);
  if (archiveFolderMatch) {
    const [, archiveId, path] = archiveFolderMatch;
    return {
      section: 'archives',
      rowId: `archive${scope}:${archiveId}:folder:${path}`,
      altRowId: `archive${scope}:${archiveId}:missingfolder:${path}`,
    };
  }

  return rest ? { section: 'archives', rowId: `archive${scope}:${rest}` } : null;
}
