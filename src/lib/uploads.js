import { formatBytes, readUploadCandidate } from './database.js';
import { countOf } from './selection.js';

/** @import { DatabaseList, DatabaseSource, UploadCandidate } from './database.js' */
/** @import { ChoiceEntry, MisterOption } from './selection.js' */

// Files and whole folders uploaded to be opened together. They wait in the Upload card, one item
// for each file and each folder chosen or dropped, each read in turn with its progress, until Open
// opens what they hold (see the app model). Only database lists (`.ini`) and databases that
// Downloader would accept are offered; a folder's files are read only with those names
// (`.ini`, `.json`, `.json.zip`), while a file chosen or dropped itself is read whatever its name.

const UPLOAD_SUFFIXES = ['.ini', '.json', '.json.zip'];
// The files a file chooser offers.
export const UPLOAD_ACCEPT = '.json,.json.zip,.ini,.ini.zip,.zip,application/json,application/zip,text/plain';

/**
 * Takes the chosen files out of a file input, then empties it so the same files can be chosen again.
 * @param {HTMLInputElement} input
 */
export function takeChosenFiles(input) {
  const files = [...(input.files ?? [])];
  input.value = '';
  return files;
}

/** @param {string} name */
export function isUploadCandidateName(name) {
  const lowerName = String(name).toLowerCase();
  return UPLOAD_SUFFIXES.some((suffix) => lowerName.endsWith(suffix));
}

/**
 * An item of the Upload card's list: a file or a folder to read, from a FileSystemEntry when it was
 * dropped (`entry`) or as a file (`file`).
 * @typedef {{ kind: 'file' | 'folder', name: string, entry: FileSystemEntry, file?: undefined }
 *   | { kind: 'file', name: string, file: File, entry?: undefined }} UploadSource
 */

/** What a drop holds (see captureDrop). @typedef {{ entries: FileSystemEntry[] | null, files: File[] }} Drop */
/** A file to read, with where it was found. @typedef {{ file: File, path: string }} FoundFile */
/**
 * A file that was read, and what it offers, if anything.
 * @typedef {FoundFile & { hash: string, candidate: UploadCandidate | null }} UploadRecord
 */
/** What an item holds, once read. @typedef {{ size: number, files: number, records: UploadRecord[] }} UploadResult */

/**
 * An item of the Upload card's list, while it waits, is read, and after.
 * @typedef {object} StagedUpload
 * @property {number} id
 * @property {'file' | 'folder'} kind
 * @property {string} name
 * @property {UploadSource} source
 * @property {'waiting' | 'listing' | 'reading' | 'done' | 'failed'} phase
 * @property {number} visited The files of a folder gone through so far.
 * @property {number} read The bytes read so far,
 * @property {number} total of all those to read.
 * @property {number} files How many files they are.
 * @property {UploadResult | null} result
 */

/**
 * A database list among uploaded files.
 * @typedef {{ kind: 'ini', source: Pick<DatabaseSource, 'sourceKind' | 'sourceLabel'> } & DatabaseList} OfferedList
 */

/**
 * What uploaded files offer (see offerUploads).
 * @typedef {object} UploadOffer
 * @property {ChoiceEntry[]} entries
 * @property {OfferedList[]} lists
 * @property {MisterOption[]} misterOptions
 * @property {number} fileCount
 * @property {number} duplicates
 */

/** What an item adds to those before it. @typedef {{ databases: number, files: number, duplicates: number }} ItemOffer */

/**
 * The items chosen files add: one for each file.
 * @param {Iterable<File>} files
 * @returns {UploadSource[]}
 */
export function sourcesFromChosenFiles(files) {
  return [...files].map((file) => ({ kind: 'file', name: file.name, file }));
}

/**
 * The items a drop adds: one for each file and each folder dropped, or for each file when the
 * browser cannot list folders.
 * @param {Drop} drop
 * @returns {UploadSource[]}
 */
export function sourcesFromDrop({ entries, files }) {
  if (entries) {
    return entries.map((entry) => ({ kind: entry.isDirectory ? 'folder' : 'file', name: entry.name, entry }));
  }

  return files.map((file) => ({ kind: 'file', name: file.name, file }));
}

/**
 * What a drop holds. Runs during the drop event, since the browser empties the drop data after it.
 * Files and folders come as entries when the browser can list folders, else as plain files.
 * @param {DataTransfer | null} dataTransfer
 * @returns {Drop}
 */
export function captureDrop(dataTransfer) {
  const items = [...(dataTransfer?.items ?? [])].filter((item) => item.kind === 'file');
  const entries = items.map((item) => item.webkitGetAsEntry?.() ?? null);
  const files = [...(dataTransfer?.files ?? [])];
  return entries.length && entries.every(Boolean) ? /** @type {Drop} */ ({ entries, files }) : { entries: null, files };
}

// How often walking a dropped folder reports how many files it has gone through.
const VISITED_PROGRESS_STEP = 50;

/**
 * The files of a drop that can hold databases, walking into folders. Paths start at the dropped
 * item, and folders that cannot be read are skipped.
 * @param {{ entries: FileSystemEntry[], files?: undefined } | { entries?: null, files: File[] }} drop
 * @param {(visited: number) => void} [onProgress]
 * @returns {Promise<FoundFile[]>}
 */
export async function listDroppedFiles({ entries, files }, onProgress = () => {}) {
  if (!entries) {
    return files.map((file) => ({ file, path: file.name }));
  }

  /** @type {FoundFile[]} */
  const found = [];
  let visited = 0;
  /** @param {FileSystemEntry} entry */
  async function visit(entry) {
    if (entry.isDirectory) {
      for (const child of await readDirectoryEntries(/** @type {FileSystemDirectoryEntry} */ (entry))) {
        await visit(child);
      }
      return;
    }

    visited += 1;
    if (entry.isFile && isUploadCandidateName(entry.name)) {
      const file = await readFileEntry(/** @type {FileSystemFileEntry} */ (entry)).catch(() => null);
      if (file) {
        found.push({ file, path: entry.fullPath.replace(/^\/+/, '') });
      }
    }
    if (visited % VISITED_PROGRESS_STEP === 0) {
      onProgress(visited);
    }
  }

  for (const entry of entries) {
    await visit(entry);
  }
  return found;
}

/**
 * @param {FileSystemFileEntry} entry
 * @returns {Promise<File>}
 */
function readFileEntry(entry) {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

/** @param {FileSystemDirectoryEntry} directory */
async function readDirectoryEntries(directory) {
  const reader = directory.createReader();
  /** @type {FileSystemEntry[]} */
  const children = [];
  try {
    for (;;) {
      /** @type {FileSystemEntry[]} */
      const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) {
        return children;
      }
      children.push(...batch);
    }
  } catch {
    return children;
  }
}

// How much of a file is read at a time, so its progress can be told.
const READ_CHUNK_BYTES = 1 << 20;

/**
 * A file's bytes, read a slice at a time; `onBytes` gets how many are read so far.
 * @param {File} file
 * @param {(read: number) => void} [onBytes]
 */
export async function readFileBytes(file, onBytes = () => {}) {
  const bytes = new Uint8Array(file.size);
  for (let offset = 0; offset < file.size; offset += READ_CHUNK_BYTES) {
    const chunk = new Uint8Array(await file.slice(offset, offset + READ_CHUNK_BYTES).arrayBuffer());
    bytes.set(chunk, offset);
    onBytes(offset + chunk.length);
  }
  return bytes;
}

/**
 * @param {FoundFile} a
 * @param {FoundFile} b
 */
const byPath = (a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Reads one uploaded file: its digest, and what it offers (readUploadCandidate), or nothing. A file
 * found in a folder counts only as what its name says, a list (`.ini`) or a database.
 * @param {FoundFile} upload
 * @param {{ inFolder?: boolean, onBytes?: (read: number) => void }} [options]
 * @returns {Promise<UploadRecord>}
 */
async function readUploadRecord({ file, path }, { inFolder = false, onBytes } = {}) {
  const bytes = await readFileBytes(file, onBytes);
  const hash = await hashContent(bytes);
  const candidate = readUploadCandidate(bytes, file.name);
  const expectedKind = path.toLowerCase().endsWith('.ini') ? 'ini' : 'database';
  return { file, path, hash, candidate: inFolder && candidate?.kind !== expectedKind ? null : candidate };
}

/**
 * What read files offer, in their order: each database file, and each entry of each database
 * list, with the path it came from; `misterOptions` are the lists' [mister] filters. Content in
 * `seenHashes`, or offered by an earlier file, is offered once: `duplicates` counts the files left out
 * for it. `seenHashes` gains what is read.
 * @param {UploadRecord[]} records
 * @param {Set<string>} [seenHashes]
 * @returns {UploadOffer}
 */
export function offerUploads(records, seenHashes = new Set()) {
  /** @type {ChoiceEntry[]} */
  const entries = [];
  /** @type {OfferedList[]} */
  const lists = [];
  /** @type {MisterOption[]} */
  const misterOptions = [];
  let fileCount = 0;
  let duplicates = 0;

  for (const { file, path, hash, candidate } of records) {
    if (seenHashes.has(hash)) {
      duplicates += candidate ? 1 : 0;
      continue;
    }

    seenHashes.add(hash);
    if (!candidate) {
      continue;
    }

    fileCount += 1;
    if (candidate.kind === 'database') {
      entries.push({ key: `file:${hash}`, dbId: candidate.dbId, title: 'Database file', origin: path, file, hash });
      continue;
    }

    /** @type {OfferedList} */
    const list = { kind: 'ini', source: { sourceKind: 'upload', sourceLabel: path }, .../** @type {DatabaseList} */ (candidate) };
    lists.push(list);
    if (list.defaultFilterPresent) {
      misterOptions.push({ key: hash, label: path, filter: list.defaultFilter });
    }
    for (const entry of list.entries) {
      entries.push({ ...entry, key: `list:${hash}:${entry.key}`, origin: path });
    }
  }

  return { entries, lists, misterOptions, fileCount, duplicates };
}

/**
 * @typedef {{ visited: number, read?: undefined, total?: undefined, files?: undefined }
 *   | { visited?: undefined, read: number, total: number, files: number }} UploadProgress
 */

/**
 * Reads an item of the Upload card's list. `onProgress` gets `{ visited }` while a folder is walked,
 * then `{ read, total, files }`: the bytes read of all those to read, and how many files they are.
 * @param {UploadSource} source
 * @param {(progress: UploadProgress) => void} [onProgress]
 * @returns {Promise<UploadResult>}
 */
export async function readUploadSource(source, onProgress = () => {}) {
  if (source.kind === 'folder') {
    const found = await listDroppedFiles({ entries: [source.entry] }, (visited) => onProgress({ visited }));
    found.sort(byPath);
    const total = found.reduce((sum, { file }) => sum + file.size, 0);
    onProgress({ read: 0, total, files: found.length });
    /** @type {UploadRecord[]} */
    const records = [];
    let before = 0;
    for (const upload of found) {
      records.push(await readUploadRecord(upload, { inFolder: true, onBytes: (read) => onProgress({ read: before + read, total, files: found.length }) }));
      before += upload.file.size;
    }
    return { size: total, files: found.length, records };
  }

  const file = source.file ?? (await readFileEntry(/** @type {FileSystemFileEntry} */ (source.entry)));
  onProgress({ read: 0, total: file.size, files: 1 });
  const record = await readUploadRecord({ file, path: source.name }, { onBytes: (read) => onProgress({ read, total: file.size, files: 1 }) });
  return { size: file.size, files: 1, records: [record] };
}

/**
 * What the items read so far offer together, in the order they were added: content an earlier item
 * offers is offered once. `byItem` holds, for each item read, the databases it adds and how many of
 * its files were already there.
 * @param {Pick<StagedUpload, 'id' | 'result'>[]} items
 * @returns {Omit<UploadOffer, 'duplicates'> & { byItem: Map<number, ItemOffer> }}
 */
export function offerStagedUploads(items) {
  /** @type {Set<string>} */
  const seenHashes = new Set();
  /** @type {ChoiceEntry[]} */
  const entries = [];
  /** @type {OfferedList[]} */
  const lists = [];
  /** @type {MisterOption[]} */
  const misterOptions = [];
  let fileCount = 0;
  /** @type {Map<number, ItemOffer>} */
  const byItem = new Map();
  for (const item of items) {
    if (!item.result) {
      continue;
    }

    const offer = offerUploads(item.result.records, seenHashes);
    entries.push(...offer.entries);
    lists.push(...offer.lists);
    misterOptions.push(...offer.misterOptions);
    fileCount += offer.fileCount;
    byItem.set(item.id, { databases: offer.entries.length, files: offer.fileCount, duplicates: offer.duplicates });
  }

  return { entries, lists, misterOptions, fileCount, byItem };
}

/**
 * What the Upload card's Open button says and does.
 * @typedef {{ kind: 'busy' | 'file' | 'none' | 'one' | 'choose', label: string, disabled: boolean }} UploadAction
 */

/**
 * An item of the Upload card's list, as it shows it (see describeStagedUpload).
 * @typedef {object} UploadRow
 * @property {number} id
 * @property {'file' | 'folder'} kind
 * @property {string} name
 * @property {string} size
 * @property {number | null} progress From 0 to 1; null while there is no telling.
 * @property {'busy' | 'ok' | 'muted' | 'warn' | 'error'} tone
 * @property {string} status
 * @property {string} detail
 */

/**
 * What the Upload card shows of its items, and what its Open button does: `file` opens the only
 * item as a single file always opened (alone or combined, a list's own picker, or why it cannot be
 * opened); `one` opens the only database found; `choose` offers them all in the picker. A file whose
 * database Downloader would not accept can still be opened alone ('Open anyway'), with its issues.
 * @param {Omit<StagedUpload, 'source'>[]} items
 */
export function describeStagedUploads(items) {
  const offer = offerStagedUploads(items);
  const rows = items.map((item) => describeStagedUpload(item, offer.byItem.get(item.id)));
  const busy = items.filter(({ phase }) => phase !== 'done' && phase !== 'failed').length;
  const count = offer.entries.length;
  const lone = items.length === 1 && items[0].kind === 'file' && items[0].phase === 'done' ? items[0] : null;

  /** @type {UploadAction} */
  let action;
  if (busy) {
    action = { kind: 'busy', label: 'Reading files…', disabled: true };
  } else if (lone) {
    action = { kind: 'file', label: count === 0 ? 'Open anyway' : count === 1 ? 'Open database' : `Open ${count} databases…`, disabled: false };
  } else if (count === 0) {
    action = { kind: 'none', label: 'No databases to open', disabled: true };
  } else {
    action = { kind: count === 1 ? 'one' : 'choose', label: count === 1 ? 'Open database' : `Open ${count} databases…`, disabled: false };
  }

  const summary = busy
    ? `Reading ${countOf(busy, 'item')}…`
    : `${countOf(count, 'database')} in ${countOf(items.length, 'item')}, ready to open.`;
  return { rows, action, summary, offer };
}

/**
 * A row: its status, short enough to share the line with the item's name, and in `detail`, the
 * whole sentence, for its tooltip.
 * @param {Omit<StagedUpload, 'source'>} item
 * @param {ItemOffer | undefined} offered
 * @returns {UploadRow}
 */
function describeStagedUpload(item, offered) {
  /** @type {UploadRow} */
  const row = { id: item.id, kind: item.kind, name: item.name, size: '', progress: 0, tone: 'busy', status: '', detail: '' };
  /**
   * @param {string} status
   * @param {string} [detail]
   */
  const say = (status, detail = status) => ({ status, detail });
  if (item.phase === 'waiting') {
    return { ...row, ...say('Waiting', 'Waiting to be read') };
  }
  if (item.phase === 'listing') {
    const size = item.visited ? countOf(item.visited, 'file') : '';
    return { ...row, size, progress: null, ...say('Looking inside…', 'Looking for the files in the folder that can hold databases') };
  }

  const percent = item.total ? Math.floor((100 * item.read) / item.total) : 0;
  if (item.phase === 'reading') {
    // Read, it is checked for databases.
    const size = item.kind === 'file' ? formatBytes(item.total) : countOf(item.files, 'file');
    const status = percent === 100 ? say('Checking…', 'Looking for databases in what was read') : say(`Reading… ${percent}%`);
    return { ...row, size, progress: percent / 100, ...status };
  }
  if (item.phase === 'failed') {
    return { ...row, progress: 1, tone: 'error', ...say('Could not be read', 'The browser could not read it') };
  }

  const { result } = /** @type {{ result: UploadResult }} */ (item);
  const size = item.kind === 'file' ? formatBytes(result.size) : countOf(result.files, 'file');
  const done = { ...row, size, progress: 1 };
  const { databases, files, duplicates } = /** @type {ItemOffer} */ (offered);
  if (!databases) {
    if (duplicates) {
      return { ...done, tone: 'muted', ...say('Already added', 'Its content is in what was added before') };
    }
    if (item.kind === 'folder') {
      return result.files
        ? { ...done, tone: 'warn', ...say('No databases', `No database Downloader would accept in its ${countOf(result.files, 'file')}`) }
        : { ...done, tone: 'warn', ...say('No database files', 'No .json, .json.zip or .ini files in it') };
    }
    return { ...done, tone: 'warn', ...say('Not a database', 'Not a database Downloader would accept') };
  }

  const count = countOf(databases, 'database');
  if (item.kind === 'file') {
    const list = result.records[0].candidate?.kind === 'ini';
    return { ...done, tone: 'ok', ...say(count, list ? `A database list with ${count}` : count) };
  }
  const already = duplicates ? `, ${countOf(duplicates, 'file')} already added` : '';
  return { ...done, tone: 'ok', ...say(count, `${count} in ${countOf(files, 'file')}${already}`) };
}

/**
 * A digest of a file's content, to recognize identical files. Pages served over plain HTTP have no
 * SubtleCrypto, so they fall back to a 53-bit hash of the content and its length.
 * @param {Uint8Array<ArrayBuffer>} bytes
 * @param {Pick<SubtleCrypto, 'digest'> | null} [subtle]
 */
export async function hashContent(bytes, subtle = globalThis.crypto?.subtle) {
  if (subtle) {
    const digest = new Uint8Array(await subtle.digest('SHA-256', bytes));
    return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (const byte of bytes) {
    h1 = Math.imul(h1 ^ byte, 2654435761);
    h2 = Math.imul(h2 ^ byte, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${bytes.length}:${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)}`;
}
