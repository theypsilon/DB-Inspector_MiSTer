import { strFromU8, unzipSync } from 'fflate';
import { linkedDatabaseUrl, parseLink } from './urlState.js';

const DISTRIBUTION_MISTER_DB_ID = 'distribution_mister';
const NO_DISTRIBUTION_MISTER_INVALID_PATHS = new Set([
  'mister',
  'menu.rbf',
  'scripts/update.sh',
]);
const INVALID_PATHS = new Set([
  'mister.ini',
  'mister_alt.ini',
  'mister_alt_1.ini',
  'mister_alt_2.ini',
  'mister_alt_3.ini',
  'mister.new',
  'downloader.ini',
]);
const INVALID_ROOT_FOLDERS = new Set(['linux', 'screenshots', 'savestates', 'downloader']);
const EXCEPTIONAL_PATHS = new Set([
  'linux',
  'linux/gamecontrollerdb',
  'linux/gamecontrollerdb/gamecontrollerdb.txt',
  'linux/gamecontrollerdb/gamecontrollerdb_user.txt',
  'yc.txt',
]);
const DISTRIBUTION_MISTER_EXCEPTIONAL_PATHS = new Set([
  'linux/pdfviewer',
  'linux/lesskey',
  'linux/glow',
]);
const LEGACY_ZIP_KIND_TO_ARCHIVE_EXTRACT = {
  extract_all_contents: 'all',
  extract_single_files: 'selective',
};
const SUPPORTED_REMOTE_SOURCE_SUFFIXES = ['.json', '.json.zip', '.ini', '.ini.zip'];
// Databases whose website does not let browsers read them, and the one read in their place. That is another
// database: a source read this way says so (`standInUrl`).
const REMOTE_SOURCE_URL_ALIASES = new Map([
  [
    'https://www.aitorgomez.net/static/mistermain/db.json.zip',
    'https://raw.githubusercontent.com/MiSTer-devel/Distribution_MiSTer/main/db.json.zip',
  ],
  [
    'https://aitorgomez.net/static/mistermain/db.json.zip',
    'https://raw.githubusercontent.com/MiSTer-devel/Distribution_MiSTer/main/db.json.zip',
  ],
]);
const UPDATE_ALL_DATABASES_SOURCE_URL =
  'https://raw.githubusercontent.com/theypsilon/Update_All_MiSTer/master/src/update_all/databases.py';
const MULTIDATABASES_CATALOG_SOURCE_URL =
  'https://raw.githubusercontent.com/theypsilon/MultiDatabases_MiSTer/main/README.md';
// The path of a GitHub release download: <owner>/<repo>/releases/latest/download/<file>, or
// <owner>/<repo>/releases/download/<tag>/<file>.
const GITHUB_RELEASE_DOWNLOAD_PATH = /^\/[^/]+\/[^/]+\/releases\/(?:latest\/download|download\/[^/]+)\/([^/]+)$/;
// A public mirror of GitHub downloads that lets websites read them. A release download goes
// through it only when reading it directly fails, as it does in browsers today.
const GITHUB_RELEASE_PROXY_URL = 'https://gh-proxy.com/';
export const GITHUB_RELEASE_PROXY_NAME = 'gh-proxy.com';
// Details that comparisons treat apart (see compare.js): an entry's hash, and where the URL of a file
// without one of its own comes from.
export const HASH_LABEL = 'MD5 HASH';
export const URL_SOURCE_LABEL = 'URL source';
export const DERIVED_URL_SOURCE = 'Derived from `base_files_url`';

export async function loadDatabaseSourceFile(file) {
  return loadDatabaseSourceBytes(new Uint8Array(await file.arrayBuffer()), file.name);
}

// An uploaded source: `name` decides how it is read, and `label` (a file name, or a path inside a
// dropped folder) is how it is shown.
export async function loadDatabaseSourceBytes(bytes, name, label = name) {
  const decoded = decodeSupportedSource(bytes, name);

  return buildLoadedSource(decoded, {
    sourceKind: 'upload',
    sourceLabel: label,
    sourceUrl: null,
    containerType: decoded.containerType,
    extractedEntry: decoded.entryName,
  });
}

// Reads one of several uploaded files without inspecting it: a database JSON that Downloader
// would accept, or a database list with at least one database. Anything else is null.
export function readUploadCandidate(bytes, name) {
  let decoded;
  try {
    decoded = decodeSupportedSource(bytes, name);
  } catch {
    return null;
  }

  if (decoded.documentType === 'ini') {
    return {
      kind: 'ini',
      entries: decoded.entries,
      defaultFilter: decoded.defaultFilter || '',
      defaultFilterPresent: Boolean(decoded.defaultFilterPresent),
    };
  }

  return isDownloaderDatabase(decoded.json) ? { kind: 'database', dbId: decoded.json.db_id } : null;
}

// The checks Downloader makes before it uses a database (DbEntity), plus a usable db_id.
export function isDownloaderDatabase(json) {
  if (!isPlainObject(json) || typeof json.db_id !== 'string' || !json.db_id.trim()) {
    return false;
  }

  const version = Object.hasOwn(json, 'v') ? json.v : 0;
  const optionalRecords = ['zips', 'archives', 'tag_dictionary'].filter((key) => Object.hasOwn(json, key));
  return (
    Number.isInteger(version) &&
    version >= 0 &&
    Number.isInteger(json.timestamp) &&
    isPlainObject(json.files) &&
    isPlainObject(json.folders) &&
    optionalRecords.every((key) => isPlainObject(json[key])) &&
    (json.linux == null || isPlainObject(json.linux)) &&
    (!Object.hasOwn(json, 'base_files_url') || typeof json.base_files_url === 'string')
  );
}

// Loads the source at `input`. A reload asks the website again instead of reusing the browser's
// cached copy.
export async function loadDatabaseSourceUrl(input, { reload = false } = {}) {
  const requestedUrl = normalizeSupportedSourceUrl(input);
  const standInUrl = REMOTE_SOURCE_URL_ALIASES.get(requestedUrl) ?? null;
  const decoded = await fetchSupportedSource(standInUrl ?? requestedUrl, { reload });

  return buildLoadedSource(decoded, {
    sourceKind: 'url',
    sourceLabel: requestedUrl,
    sourceUrl: decoded.finalUrl,
    requestedUrl,
    standInUrl,
    readThrough: decoded.readThrough,
    containerType: decoded.containerType,
    extractedEntry: decoded.entryName,
  });
}

export async function loadRuntimeDatabaseCatalog() {
  const [updateAllResponse, multiDatabasesResponse] = await Promise.all([
    fetch(UPDATE_ALL_DATABASES_SOURCE_URL),
    fetch(MULTIDATABASES_CATALOG_SOURCE_URL),
  ]);

  if (!updateAllResponse.ok) {
    throw new Error(
      `Could not load the database catalog: Update_All returned ${updateAllResponse.status} ${updateAllResponse.statusText}.`,
    );
  }

  if (!multiDatabasesResponse.ok) {
    throw new Error(
      `Could not load the database catalog: MultiDatabases returned ${multiDatabasesResponse.status} ${multiDatabasesResponse.statusText}.`,
    );
  }

  const [updateAllSource, multiDatabasesSource] = await Promise.all([
    updateAllResponse.text(),
    multiDatabasesResponse.text(),
  ]);

  return mergeRuntimeDatabaseCatalogEntries(
    parseRuntimeDatabaseCatalog(updateAllSource),
    parseMultiDatabasesCatalog(multiDatabasesSource),
  );
}

export function applyInspectionFilter(inspection, rawFilterInput) {
  if (!inspection) {
    return null;
  }

  const filterState = parseDownloaderFilter(rawFilterInput);
  const issues = [...inspection.issues];

  for (const issue of filterState.issues) {
    addIssue(issues, issue.level, issue.context, issue.message);
  }

  const unfilteredCounts = countInspectionResultRecords(
    inspection.filesystemRecords,
    inspection.archiveViews,
  );

  if (!filterState.isFiltering) {
    return {
      ...inspection,
      issues,
      activeFilter: buildInspectionFilterSummary(filterState, unfilteredCounts),
    };
  }

  const filesystemRecords = inspection.filesystemRecords.filter((record) =>
    recordMatchesDownloaderFilter(record, filterState),
  );
  const archiveViews = inspection.archiveViews
    .map((archive) => {
      const sourceSummaryRecords = Array.isArray(archive.summaryRecords) ? archive.summaryRecords : [];
      const summaryRecords = sourceSummaryRecords.filter((record) =>
        recordMatchesDownloaderFilter(record, filterState),
      );

      return {
        ...archive,
        summaryRecords,
        tree: buildTreeFromRecords(summaryRecords, archive.nodeId),
        keepWhenEmpty: sourceSummaryRecords.length === 0,
      };
    })
    .filter((archive) => archive.summaryRecords.length > 0 || archive.keepWhenEmpty)
    .map(({ keepWhenEmpty, ...archive }) => archive);

  const resultCounts = countInspectionResultRecords(filesystemRecords, archiveViews);

  return {
    ...inspection,
    issues,
    filesystemRecords,
    filesystemTree: buildTreeFromRecords(filesystemRecords, 'database'),
    archiveViews,
    activeFilter: buildInspectionFilterSummary(filterState, resultCounts),
  };
}

export function summarizeInspectionStorage(inspection, clusterSizeBytes) {
  const fileSizes = collectInspectionFileSizes(inspection);
  const rawBytes = fileSizes.reduce((sum, size) => sum + size, 0);

  return {
    rawBytes,
    clusteredBytes: calculateClusteredFileBytes(fileSizes, clusterSizeBytes),
    sizedFileCount: fileSizes.length,
    unsizedFileCount: countInspectionUnsizedFiles(inspection),
  };
}

export function calculateClusteredFileBytes(fileSizes, clusterSizeBytes) {
  const normalizedClusterSize = Number(clusterSizeBytes);
  if (!Number.isFinite(normalizedClusterSize) || normalizedClusterSize <= 0) {
    return 0;
  }

  return fileSizes.reduce((sum, size) => {
    if (!Number.isFinite(size) || size < 0) {
      return sum;
    }

    if (size === 0) {
      return sum;
    }

    return sum + Math.ceil(size / normalizedClusterSize) * normalizedClusterSize;
  }, 0);
}

export function formatBytes(value) {
  if (!Number.isFinite(value)) {
    return 'Unknown size';
  }

  if (value === 0) {
    return '0 B';
  }

  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1);
  const amount = value / 1024 ** exponent;
  const digits = amount >= 100 || exponent === 0 ? 0 : 1;

  return `${amount.toFixed(digits)} ${units[exponent]}`;
}

export function formatTimestamp(value) {
  if (!Number.isFinite(value)) {
    return 'Unknown timestamp';
  }

  const date = new Date(value * 1000);
  if (Number.isNaN(date.getTime())) {
    return 'Invalid timestamp';
  }

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'full',
    timeStyle: 'long',
  }).format(date);
}

async function buildLoadedSource(decoded, source) {
  if (decoded.documentType === 'json') {
    return {
      kind: 'database',
      inspection: await inspectDatabase(decoded.json, source),
    };
  }

  return {
    kind: 'ini',
    source,
    entries: decoded.entries,
    defaultFilter: decoded.defaultFilter || '',
    defaultFilterPresent: Boolean(decoded.defaultFilterPresent),
  };
}

function normalizeSupportedSourceUrl(input, { baseUrl = null } = {}) {
  let parsedUrl;
  try {
    parsedUrl = baseUrl ? new URL(String(input).trim(), baseUrl) : new URL(String(input).trim());
  } catch {
    if (baseUrl) {
      throw new Error('URL should be absolute or resolvable relative to its source.');
    }

    throw new Error('Enter an absolute URL that ends in .json, .json.zip, .ini, or .ini.zip.');
  }

  const path = parsedUrl.pathname.toLowerCase();
  if (!SUPPORTED_REMOTE_SOURCE_SUFFIXES.some((suffix) => path.endsWith(suffix))) {
    throw new Error('URLs must end in .json, .json.zip, .ini, or .ini.zip.');
  }

  return parsedUrl.toString();
}

async function fetchSupportedSource(url, { reload = false } = {}) {
  const { bytes, fallbackName, finalUrl, readThrough } = await fetchSourceBytes(url, { reload });
  const decoded = decodeSupportedSource(bytes, fallbackName, {
    baseUrl: finalUrl,
  });

  return {
    ...decoded,
    finalUrl,
    readThrough,
  };
}

async function fetchJsonish(url) {
  const { bytes, fallbackName, finalUrl } = await fetchSourceBytes(url);
  const decoded = decodeJsonish(bytes, fallbackName);

  return {
    ...decoded,
    finalUrl,
  };
}

// A source's bytes. One read through the release mirror keeps the release download as its URL, so
// what it names relatively (an archive's summary file) resolves against the release, and says so
// in `readThrough`.
async function fetchSourceBytes(url, { reload = false } = {}) {
  const { response, release } = await fetchRemoteResource(url, { reload });
  if (!response.ok) {
    throw new Error(`Request failed with ${response.status} ${response.statusText}.`);
  }

  return {
    bytes: new Uint8Array(await response.arrayBuffer()),
    fallbackName: release?.fileName ?? (response.url.split('/').pop() || url),
    finalUrl: release?.url ?? (response.url || url),
    readThrough: release ? GITHUB_RELEASE_PROXY_NAME : null,
  };
}

// The response for `url`, and the release download it is when it was read through the mirror.
async function fetchRemoteResource(url, { reload = false } = {}) {
  /** @type {RequestInit} */
  const init = reload ? { redirect: 'follow', cache: 'no-cache' } : { redirect: 'follow' };
  try {
    return { response: await fetch(url, init), release: null };
  } catch (error) {
    if (error instanceof TypeError) {
      const release = findGitHubReleaseDownload(url);
      const proxied = release ? await fetchThroughReleaseProxy(release.url, init) : null;
      if (proxied) {
        return { response: proxied, release };
      }
      throw new Error(
        release
          ? `GitHub does not let websites read release downloads, so ${url} cannot be opened in the browser. Download ${release.fileName} and drag it into Upload to inspect it.`
          : `Could not open ${url} in the browser. The website may block direct access or be temporarily unavailable.`,
        { cause: error },
      );
    }

    throw error;
  }
}

// A release download through the mirror, or null when the mirror cannot give it.
async function fetchThroughReleaseProxy(releaseUrl, init) {
  try {
    const response = await fetch(`${GITHUB_RELEASE_PROXY_URL}${releaseUrl}`, init);
    return response.ok ? response : null;
  } catch {
    return null;
  }
}

// A GitHub release download ({ url, fileName }), or null when `url` is not one. GitHub sends no CORS
// headers for release downloads, at any step of their redirects, so browsers cannot read them
// directly: the page reads them through a mirror (GITHUB_RELEASE_PROXY_URL), and when that fails
// too, they can only be downloaded.
export function findGitHubReleaseDownload(url) {
  let parsedUrl;
  try {
    parsedUrl = new URL(String(url).trim());
  } catch {
    return null;
  }

  const match = GITHUB_RELEASE_DOWNLOAD_PATH.exec(parsedUrl.pathname);
  if (parsedUrl.protocol !== 'https:' || !['github.com', 'www.github.com'].includes(parsedUrl.hostname) || !match) {
    return null;
  }

  let fileName = match[1];
  try {
    fileName = decodeURIComponent(fileName);
  } catch {
    // A name with a stray % stays as written.
  }

  return { url: parsedUrl.toString(), fileName };
}

// The GitHub release downloads named in a message, such as the errors of the sources that failed.
export function findGitHubReleaseDownloads(message) {
  const downloads = [];
  for (const [candidate] of String(message).matchAll(/https:\/\/(?:www\.)?github\.com\/\S+/g)) {
    const download = findGitHubReleaseDownload(candidate.replace(/[.,;:)]+$/, ''));
    if (download && !downloads.some(({ url }) => url === download.url)) {
      downloads.push(download);
    }
  }

  return downloads;
}

function decodeSupportedSource(bytes, sourceName, { baseUrl = null } = {}) {
  const lowerName = String(sourceName || '').toLowerCase();
  if (lowerName.endsWith('.zip') || looksLikeZip(bytes)) {
    const entries = unzipFileEntries(bytes, sourceName);
    const supportedEntries = entries.filter(([name]) => isSupportedSourceEntry(name));
    if (!supportedEntries.length) {
      throw new Error(`ZIP archive ${sourceName} does not contain any .json or .ini files.`);
    }

    const selectedEntry = pickSupportedSourceEntry(supportedEntries, lowerName);
    return parseSupportedSourceText(strFromU8(selectedEntry[1]), selectedEntry[0], {
      containerType: 'zip',
      entryName: selectedEntry[0],
      baseUrl,
    });
  }

  return parseSupportedSourceText(strFromU8(bytes), sourceName, {
    containerType: lowerName.endsWith('.ini') ? 'ini' : 'json',
    entryName: null,
    baseUrl,
  });
}

function decodeJsonish(bytes, sourceName) {
  const lowerName = String(sourceName || '').toLowerCase();
  if (lowerName.endsWith('.zip') || looksLikeZip(bytes)) {
    const entries = unzipFileEntries(bytes, sourceName);
    const jsonEntry =
      entries.find(([name]) => name.toLowerCase().endsWith('.json')) ?? entries[0];

    return {
      json: parseJsonContent(jsonEntry[1], sourceName),
      containerType: 'zip',
      entryName: jsonEntry[0],
    };
  }

  return {
    json: parseJsonContent(bytes, sourceName),
    containerType: 'json',
    entryName: null,
  };
}

function unzipFileEntries(bytes, sourceName) {
  let archive;
  try {
    archive = unzipSync(bytes);
  } catch (error) {
    throw new Error(`Could not unzip ${sourceName}: ${error.message}`, { cause: error });
  }

  const entries = Object.entries(archive).filter(([name]) => !name.endsWith('/'));
  if (!entries.length) {
    throw new Error(`ZIP archive ${sourceName} does not contain any files.`);
  }

  return entries;
}

// Accepts decoded text or raw bytes; decoding failures are reported like parse failures.
function parseJsonContent(content, sourceName) {
  try {
    return JSON.parse(typeof content === 'string' ? content : strFromU8(content));
  } catch (error) {
    throw new Error(`Could not parse JSON inside ${sourceName}: ${error.message}`, { cause: error });
  }
}

function parseSupportedSourceText(text, sourceName, { containerType, entryName, baseUrl }) {
  const lowerName = String(sourceName || '').toLowerCase();
  const inferredJsonContainerType = entryName ? containerType : 'json';
  const inferredIniContainerType = entryName ? containerType : 'ini';

  function parseJson() {
    return {
      documentType: 'json',
      json: parseJsonContent(text, sourceName),
      containerType: inferredJsonContainerType,
      entryName,
    };
  }

  function parseIni() {
    try {
      const parsedIni = parseDatabaseListIni(text, sourceName, { baseUrl });
      return {
        documentType: 'ini',
        entries: parsedIni.entries,
        defaultFilter: parsedIni.defaultFilter,
        defaultFilterPresent: parsedIni.defaultFilterPresent,
        containerType: inferredIniContainerType,
        entryName,
      };
    } catch (error) {
      throw new Error(`Could not parse INI inside ${sourceName}: ${error.message}`, { cause: error });
    }
  }

  if (lowerName.endsWith('.json')) {
    return parseJson();
  }

  if (lowerName.endsWith('.ini')) {
    return parseIni();
  }

  try {
    return parseJson();
  } catch (jsonError) {
    try {
      return parseIni();
    } catch (iniError) {
      throw new Error(`${jsonError.message} ${iniError.message}`, { cause: iniError });
    }
  }
}

function isSupportedSourceEntry(name) {
  const lowerName = String(name || '').toLowerCase();
  return lowerName.endsWith('.json') || lowerName.endsWith('.ini');
}

function pickSupportedSourceEntry(entries, archiveName) {
  const preferredExtension = archiveName.endsWith('.ini.zip')
    ? '.ini'
    : archiveName.endsWith('.json.zip')
      ? '.json'
      : null;

  if (preferredExtension) {
    const preferredEntry = entries.find(([name]) =>
      name.toLowerCase().endsWith(preferredExtension),
    );
    if (preferredEntry) {
      return preferredEntry;
    }
  }

  return (
    entries.find(([name]) => name.toLowerCase().endsWith('.json')) ||
    entries.find(([name]) => name.toLowerCase().endsWith('.ini')) ||
    entries[0]
  );
}

function parseDatabaseListIni(source, sourceName, { baseUrl = null } = {}) {
  const lines = String(source).replaceAll('\r\n', '\n').split('\n');
  const entries = [];
  let currentEntry = null;
  let ignoredSectionActive = false;
  let ignoredSectionName = '';
  let defaultFilter = '';
  let defaultFilterPresent = false;

  function finalizeEntry() {
    if (!currentEntry) {
      return;
    }

    if (!currentEntry.dbId) {
      throw new Error(`Line ${currentEntry.line} has an empty section name.`);
    }

    if (!currentEntry.dbUrl) {
      throw new Error(`Section [${currentEntry.dbId}] is missing a database URL.`);
    }

    entries.push({
      dbId: currentEntry.dbId,
      dbUrl: normalizeReferencedDatabaseUrl(currentEntry.dbUrl, {
        baseUrl,
        dbId: currentEntry.dbId,
      }),
      defaultFilter: currentEntry.defaultFilter,
      defaultFilterPresent: currentEntry.defaultFilterPresent,
    });
  }

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index];
    const trimmedLine = rawLine.trim();

    if (!trimmedLine || trimmedLine.startsWith(';') || trimmedLine.startsWith('#')) {
      continue;
    }

    const sectionMatch = trimmedLine.match(/^\[(.+)\]$/);
    if (sectionMatch) {
      finalizeEntry();
      const sectionName = sectionMatch[1].trim();
      ignoredSectionName = sectionName.toLowerCase();
      ignoredSectionActive = isIgnoredDatabaseListSection(sectionName);
      currentEntry = ignoredSectionActive
        ? null
        : {
            dbId: sectionName,
            dbUrl: '',
            defaultFilter: '',
            defaultFilterPresent: false,
            line: index + 1,
          };
      continue;
    }

    const separatorIndex = rawLine.indexOf('=');
    if (separatorIndex === -1) {
      throw new Error(
        `Line ${index + 1} in ${sourceName} must be a section like [name] or a setting like key=value.`,
      );
    }

    const key = rawLine.slice(0, separatorIndex).trim().toLowerCase();
    const value = rawLine.slice(separatorIndex + 1).trim();

    if (!currentEntry) {
      if (ignoredSectionActive) {
        if (ignoredSectionName === 'mister' && key === 'filter') {
          defaultFilter = value;
          defaultFilterPresent = true;
        }
        continue;
      }

      throw new Error(`Line ${index + 1} appears before any section header in ${sourceName}.`);
    }

    if (key === 'db_url') {
      currentEntry.dbUrl = value;
    } else if (key === 'filter') {
      currentEntry.defaultFilter = value;
      currentEntry.defaultFilterPresent = true;
    }
  }

  finalizeEntry();

  if (!entries.length) {
    throw new Error('No database entries with a URL were found.');
  }

  const resolvedEntries = entries.map((entry, index) => ({
    key: `${index}:${entry.dbId}`,
    dbId: entry.dbId,
    dbUrl: entry.dbUrl,
    // The section's own `filter` line as written, before [mister] is expanded into it.
    sectionFilter: entry.defaultFilterPresent ? entry.defaultFilter : null,
    defaultFilter: entry.defaultFilterPresent
      ? resolveInheritedFilterValue(entry.defaultFilter, defaultFilterPresent ? defaultFilter : '')
      : defaultFilter,
    defaultFilterPresent: entry.defaultFilterPresent || defaultFilterPresent,
    // Whether the entry had an explicit filter (not just inherited from [mister]).
    // Used to decide whether the INI entry filter overrides the database's own default_options.filter.
    defaultFilterExplicit: entry.defaultFilterPresent,
  }));

  return {
    entries: resolvedEntries,
    defaultFilter,
    defaultFilterPresent,
  };
}

function isIgnoredDatabaseListSection(sectionName) {
  return String(sectionName).trim().toLowerCase() === 'mister';
}

// Expands the `[mister]` inheritance token used by INI entry filters and database defaults.
export function resolveInheritedFilterValue(filterValue, inheritedFilterValue) {
  return String(filterValue || '')
    .replaceAll(/\[\s*mister\s*\]/gi, inheritedFilterValue)
    .trim();
}

function normalizeReferencedDatabaseUrl(input, { baseUrl = null, dbId = '' } = {}) {
  try {
    return normalizeSupportedSourceUrl(input, { baseUrl });
  } catch (error) {
    if (dbId) {
      throw new Error(`Section [${dbId}] has an invalid database URL. ${error.message}`, { cause: error });
    }

    throw error;
  }
}

function parseRuntimeDatabaseCatalog(source) {
  const normalizedSource = String(source).replaceAll('\r\n', '\n');
  const constants = new Map();

  for (const line of normalizedSource.split('\n')) {
    const match = line.match(/^\s*([A-Z][A-Z0-9_]*)\s*=\s*(['"])(.*?)\2\s*$/);
    if (match) {
      constants.set(match[1], match[3]);
    }
  }

  const entries = [];

  for (const line of normalizedSource.split('\n')) {
    const match = line.match(
      /^\s*self\.(\w+)\s*=\s*Database\(db_id=(.+?),\s*db_url=(.+?),\s*title=(.+?)\)\s*$/,
    );
    if (!match) {
      continue;
    }

    const dbId = resolvePythonScalar(match[2], constants);
    const dbUrl = resolvePythonScalar(match[3], constants);
    const title = resolvePythonScalar(match[4], constants);

    if (!dbId || !dbUrl || !title) {
      continue;
    }

    entries.push({
      key: match[1],
      dbId,
      dbUrl,
      title,
    });
  }

  if (!entries.length) {
    throw new Error('Could not find any database entries in the catalog.');
  }

  return entries;
}

export function parseMultiDatabasesCatalog(source) {
  const entries = [];
  const seenDatabaseUrls = new Set();

  for (const line of String(source).replaceAll('\r\n', '\n').split('\n')) {
    const inspectLinkMatch = line.match(/\[Inspect\]\(([^)\s]+)\)/i);
    if (!inspectLinkMatch) {
      continue;
    }

    let databaseUrl;
    try {
      // Inspect links name their database as ?database-url=<url>, or as #db=<url>.
      const inspectUrl = new URL(inspectLinkMatch[1]);
      const databaseUrlParam =
        inspectUrl.searchParams.get('database-url') || linkedDatabaseUrl(parseLink(inspectUrl.hash.slice(1)));
      if (!databaseUrlParam) {
        continue;
      }

      databaseUrl = normalizeSupportedSourceUrl(databaseUrlParam);
    } catch {
      continue;
    }

    const comparableDatabaseUrl = normalizeComparableUrl(databaseUrl);
    if (!comparableDatabaseUrl || seenDatabaseUrls.has(comparableDatabaseUrl)) {
      continue;
    }

    const dbId = deriveCatalogDbIdFromUrl(databaseUrl);
    if (!dbId) {
      continue;
    }

    seenDatabaseUrls.add(comparableDatabaseUrl);
    entries.push({
      key: `multidatabases:${comparableDatabaseUrl}`,
      dbId,
      dbIdApproximate: true,
      dbUrl: databaseUrl,
      title: parseMultiDatabasesCatalogTitle(line) || dbId,
    });
  }

  if (!entries.length) {
    throw new Error('Could not find any database Inspect links in the MultiDatabases catalog.');
  }

  return entries;
}

export function mergeRuntimeDatabaseCatalogEntries(updateAllEntries, multiDatabasesEntries) {
  const knownDatabaseUrls = new Set(
    updateAllEntries.map((entry) => normalizeComparableUrl(entry.dbUrl)).filter(Boolean),
  );
  const newMultiDatabasesEntries = [];

  for (const entry of multiDatabasesEntries) {
    const comparableDatabaseUrl = normalizeComparableUrl(entry.dbUrl);
    if (!comparableDatabaseUrl || knownDatabaseUrls.has(comparableDatabaseUrl)) {
      continue;
    }

    knownDatabaseUrls.add(comparableDatabaseUrl);
    newMultiDatabasesEntries.push(entry);
  }

  return [...updateAllEntries, ...newMultiDatabasesEntries];
}

function parseMultiDatabasesCatalogTitle(line) {
  const firstCellMatch = String(line).match(/^\s*\|\s*(.*?)\s*\|/);
  if (!firstCellMatch) {
    return '';
  }

  const cell = firstCellMatch[1].trim();
  const linkMatch = cell.match(/^\[([^\]]+)\]\([^)]+\)$/);
  return (linkMatch?.[1] || cell).replaceAll(/\\([\\`*_[\]{}()#+\-.!|>])/g, '$1').trim();
}

function deriveCatalogDbIdFromUrl(databaseUrl) {
  try {
    const pathSegments = new URL(databaseUrl).pathname.split('/').filter(Boolean);
    const databaseFolder = decodeURIComponent(pathSegments[pathSegments.length - 2] || '').trim();
    return databaseFolder ? `MultiDatabases/${databaseFolder}` : '';
  } catch {
    return '';
  }
}

// Canonical form used to compare database URLs (catalog de-duplication, loop detection).
export function normalizeComparableUrl(value) {
  try {
    return new URL(String(value).trim()).toString().toLowerCase();
  } catch {
    return '';
  }
}

function resolvePythonScalar(token, constants) {
  const value = String(token).trim();
  if (!value) {
    return '';
  }

  if (constants.has(value)) {
    return constants.get(value) || '';
  }

  if (
    (value.startsWith("'") && value.endsWith("'")) ||
    (value.startsWith('"') && value.endsWith('"'))
  ) {
    return value.slice(1, -1).replaceAll(/\\(['"\\])/g, '$1');
  }

  return '';
}

function looksLikeZip(bytes) {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

function deriveInspectableArchives(rawDatabase, version, issues) {
  const explicitArchives = asRecord(rawDatabase.archives);

  if (version !== 0) {
    return explicitArchives;
  }

  const legacyZips = asRecord(rawDatabase.zips);
  const derivedArchives = Object.fromEntries(
    Object.entries(legacyZips)
      .filter(([, zip]) => isPlainObject(zip))
      .map(([zipId, zip]) => [zipId, convertLegacyZipToArchive(zipId, zip)]),
  );

  if (Object.keys(derivedArchives).length) {
    addIssue(
      issues,
      'info',
      'database',
      `Inferred ${Object.keys(derivedArchives).length} current-style archives from legacy v0 \`zips\`.`,
    );
  }

  return {
    ...derivedArchives,
    ...explicitArchives,
  };
}

function convertLegacyZipToArchive(zipId, zip) {
  const legacyZip = asRecord(zip);
  const targetFolderPath = getString(legacyZip.target_folder_path);
  const usesLegacyExternalPath = Boolean(targetFolderPath?.startsWith('|'));
  const normalizedTargetFolder = usesLegacyExternalPath ? targetFolderPath.slice(1) : targetFolderPath;
  const extract = LEGACY_ZIP_KIND_TO_ARCHIVE_EXTRACT[getString(legacyZip.kind)] || getString(legacyZip.kind);
  const archive = {
    __legacyZip: true,
    format: getString(legacyZip.format) || 'zip',
    extract,
    description: getString(legacyZip.description) || zipId,
    target_folder: normalizedTargetFolder || undefined,
    archive_file: isPlainObject(legacyZip.contents_file) ? { ...legacyZip.contents_file } : {},
    base_files_url: getString(legacyZip.base_files_url) || undefined,
    path: getString(legacyZip.path) || (usesLegacyExternalPath ? 'pext' : undefined),
  };

  if (isPlainObject(legacyZip.internal_summary)) {
    archive.summary_inline = convertLegacyZipSummary({
      summary: legacyZip.internal_summary,
      archivePathKind: archive.path,
      extractMode: archive.extract,
    });
  } else if (isPlainObject(legacyZip.summary_file)) {
    archive.summary_file = { ...legacyZip.summary_file };
  }

  return archive;
}

function convertLegacyZipSummary({ summary, archivePathKind, extractMode }) {
  const summaryRecord = isPlainObject(summary) ? summary : {};
  const files = asRecord(summaryRecord.files);
  const folders = asRecord(summaryRecord.folders);
  const shouldForcePext = extractMode === 'all' && archivePathKind === 'pext';
  const shouldRemovePext = extractMode === 'all' && archivePathKind !== 'pext';

  const adjustPextPath = (entry) => {
    if (shouldForcePext) {
      entry.path = 'pext';
    } else if (shouldRemovePext && entry.path === 'pext') {
      delete entry.path;
    }

    return entry;
  };

  return {
    ...summaryRecord,
    files: Object.fromEntries(
      Object.entries(files).map(([path, file]) => [
        path,
        adjustPextPath(reverseLegacyZipFileSummaryFields(file)),
      ]),
    ),
    folders: Object.fromEntries(
      Object.entries(folders).map(([path, folder]) => [
        path,
        adjustPextPath(reverseLegacyZipFolderSummaryFields(folder)),
      ]),
    ),
  };
}

function reverseLegacyZipFileSummaryFields(file) {
  const entry = isPlainObject(file) ? { ...file } : {};
  renameField(entry, 'zip_id', 'arc_id');
  renameField(entry, 'zip_path', 'arc_at');
  return entry;
}

function reverseLegacyZipFolderSummaryFields(folder) {
  const entry = isPlainObject(folder) ? { ...folder } : {};
  renameField(entry, 'zip_id', 'arc_id');
  return entry;
}

function renameField(record, fromKey, toKey) {
  if (Object.hasOwn(record, fromKey)) {
    record[toKey] = record[fromKey];
    delete record[fromKey];
  }
}

async function inspectDatabase(rawDatabase, source) {
  if (!isPlainObject(rawDatabase)) {
    throw new Error('The loaded file does not contain a JSON object.');
  }

  const issues = [];
  const rawVersion = rawDatabase.v;
  const version = Number.isInteger(rawVersion) ? rawVersion : 0;
  const dbId = getString(rawDatabase.db_id) || '';
  const timestamp = Number(rawDatabase.timestamp);
  const files = asRecord(rawDatabase.files);
  const folders = asRecord(rawDatabase.folders);
  const archives = deriveInspectableArchives(rawDatabase, version, issues);
  const dbBaseFilesUrl = getString(rawDatabase.base_files_url);
  const tagDictionary =
    asRecord(rawDatabase.tag_dictionary) ?? asRecord(rawDatabase.tags_dictionary) ?? {};

  if (rawDatabase.tag_dictionary == null && rawDatabase.tags_dictionary != null) {
    addIssue(
      issues,
      'warning',
      'database',
      'The JSON uses `tags_dictionary`; the documented field name is `tag_dictionary`.',
    );
  }

  if (!getString(rawDatabase.db_id)) {
    addIssue(issues, 'error', 'database', '`db_id` is missing or empty.');
  }

  if (!Number.isInteger(timestamp)) {
    addIssue(issues, 'error', 'database', '`timestamp` should be a UNIX epoch integer.');
  }

  if (rawVersion == null) {
    addIssue(issues, 'info', 'database', '`v` is omitted, so the effective version is 0.');
  } else if (!Number.isInteger(rawVersion)) {
    addIssue(issues, 'warning', 'database', '`v` should be an integer.');
  } else if (rawVersion > 1) {
    addIssue(
      issues,
      'warning',
      'database',
      `Spec version ${rawVersion} is newer than the currently documented v1 format.`,
    );
  }

  if (!isPlainObject(rawDatabase.files)) {
    addIssue(issues, 'error', 'database', '`files` should be an object.');
  }

  if (!isPlainObject(rawDatabase.folders)) {
    addIssue(issues, 'error', 'database', '`folders` should be an object.');
  }

  const tagLookup = buildTagLookup(tagDictionary);

  const filesystemRecords = [
    ...Object.entries(folders).map(([path, folder]) =>
      buildFolderRecord({
        scope: 'database',
        context: 'folders',
        path,
        dbVersion: version,
        dbId,
        folder,
        tagLookup,
        issues,
      }),
    ),
    ...Object.entries(files).map(([path, file]) =>
      buildFileRecord({
        scope: 'database',
        context: 'files',
        path,
        dbVersion: version,
        dbId,
        file,
        tagLookup,
        issues,
        baseFilesUrl: dbBaseFilesUrl,
      }),
    ),
  ].filter(Boolean);

  const archiveViews = await Promise.all(
    Object.entries(archives)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([archiveId, archive]) =>
      buildArchiveView({
        archiveId,
        archive,
        dbVersion: version,
        dbId,
        databaseBaseFilesUrl: dbBaseFilesUrl,
        sourceUrl: source.sourceUrl,
        tagLookup,
        issues,
      }),
    ),
  );

  sortTagsByRareness([...filesystemRecords, ...archiveViews.flatMap((archive) => archive.summaryRecords)]);

  const missingFolders = findMissingParentFolders(files, folders);
  for (const missingPath of missingFolders) {
    addIssue(
      issues,
      'warning',
      'folders',
      `Folder \`${missingPath}/\` is not declared in \`folders\` but is needed as a parent directory.`,
    );
  }

  const filesystemTree = buildTreeFromRecords(filesystemRecords, 'database');
  const allTagNames = Object.entries(tagDictionary)
    .map(([tagName, tagIndex]) => ({
      name: tagName,
      index: tagIndex,
    }))
    .sort((left, right) => String(left.name).localeCompare(String(right.name)));

  return {
    source,
    issues,
    filesystemRecords,
    overview: {
      dbId: getString(rawDatabase.db_id) || '(missing)',
      version,
      timestamp,
      timestampLabel: formatTimestamp(timestamp),
      baseFilesUrl: dbBaseFilesUrl,
      defaultFilter: getString(rawDatabase.default_options?.filter),
      importedDatabases: Array.isArray(rawDatabase.db_files) ? rawDatabase.db_files : [],
      linux: readLinux(rawDatabase.linux),
      tagDictionary: allTagNames,
      counts: {
        files: Object.keys(files).length,
        folders: Object.keys(folders).length,
        archives: Object.keys(archives).length,
      },
    },
    filesystemTree,
    archiveViews,
  };
}

// The Linux system a database updates MiSTer to (its `linux`), or null when it brings none. A part that
// is missing, or not what it should be, is null: a database is anybody's file.
function readLinux(linux) {
  if (!isPlainObject(linux)) {
    return null;
  }

  const textOf = (value) => getString(typeof value === 'number' ? String(value) : value);
  return {
    version: textOf(linux.version),
    hash: textOf(linux.hash),
    size: normalizeRecordSize(linux.size ?? undefined),
    url: getString(linux.url),
  };
}

async function buildArchiveView({
  archiveId,
  archive,
  dbVersion,
  dbId,
  databaseBaseFilesUrl,
  sourceUrl,
  tagLookup,
  issues,
}) {
  const localIssues = [];
  const issueContext = archiveId || 'archive';
  const archiveRecord = isPlainObject(archive) ? archive : {};
  const archiveBaseFilesUrl = getString(archiveRecord.base_files_url);
  const archiveFile = isPlainObject(archiveRecord.archive_file) ? archiveRecord.archive_file : {};
  const archivePath = getString(archiveRecord.target_folder);
  const archivePathInfo = normalizeDestinationPathForDisplay(archivePath, dbVersion);

  if (!archiveId) {
    addIssue(issues, 'error', 'archive', 'An archive key is empty.');
    addIssue(localIssues, 'error', 'archive', 'Archive key is empty.');
  }

  if (archiveRecord.extract === 'all' && !archivePathInfo.displayPath) {
    addIssue(issues, 'error', issueContext, '`target_folder` is required when `extract` is `all`.');
    addIssue(localIssues, 'error', issueContext, '`target_folder` is required.');
  }

  if (archivePathInfo.displayPath) {
    validateDestinationPath(
      archivePathInfo.displayPath,
      'folder',
      dbId,
      'archives.target_folder',
      localIssues,
      issueContext,
    );
  }

  let summary = null;
  let summarySource = 'missing';
  let loadedSummaryFile = null;

  if (isPlainObject(archiveRecord.summary_file)) {
    summarySource = 'summary_file';
    const summaryFile = archiveRecord.summary_file;
    const summaryUrl = getString(summaryFile.url);

    if (!summaryUrl) {
      addIssue(localIssues, 'error', issueContext, '`summary_file.url` is missing.');
    } else {
      const resolvedSummaryUrl = resolveUrl(summaryUrl, sourceUrl);
      if (!resolvedSummaryUrl) {
        addIssue(localIssues, 'error', issueContext, `Could not resolve summary file URL ${summaryUrl}.`);
      } else {
        loadedSummaryFile = resolvedSummaryUrl;
        try {
          const decoded = await fetchJsonish(resolvedSummaryUrl);
          summary = archiveRecord.__legacyZip
            ? convertLegacyZipSummary({
                summary: decoded.json,
                archivePathKind: getString(archiveRecord.path),
                extractMode: getString(archiveRecord.extract),
              })
            : decoded.json;
          const summaryFileKind = decoded.containerType === 'zip' ? '.json.zip' : '.json';
          summarySource = `${archiveRecord.__legacyZip ? 'legacy ' : ''}summary_file (${summaryFileKind})`;
        } catch (error) {
          addIssue(localIssues, 'error', issueContext, `Could not load summary_file: ${error.message}`);
        }
      }
    }
  } else if (isPlainObject(archiveRecord.summary_inline)) {
    summary = archiveRecord.summary_inline;
    summarySource = archiveRecord.__legacyZip ? 'legacy internal_summary' : 'summary_inline';
  } else {
    addIssue(localIssues, 'error', issueContext, 'Archives need either `summary_inline` or `summary_file`.');
  }

  for (const issue of localIssues) {
    addIssue(issues, issue.level, issue.context, issue.message);
  }

  const summaryFiles = asRecord(summary?.files);
  const summaryFolders = asRecord(summary?.folders);
  const summaryBaseFilesUrl = getString(summary?.base_files_url);

  const summaryRecords = [
    ...Object.entries(summaryFolders).map(([path, folder]) =>
      buildArchiveFolderRecord({
        archiveId,
        path,
        dbVersion,
        dbId,
        folder,
        tagLookup,
        issues,
        localIssues,
      }),
    ),
    ...Object.entries(summaryFiles).map(([path, file]) =>
      buildArchiveFileRecord({
        archiveId,
        path,
        dbVersion,
        dbId,
        file,
        archiveExtractMode: getString(archiveRecord.extract),
        tagLookup,
        issues,
        localIssues,
        archiveBaseFilesUrl: archiveBaseFilesUrl || summaryBaseFilesUrl,
        databaseBaseFilesUrl,
      }),
    ),
  ].filter(Boolean);

  const missingArchiveFolders = findMissingParentFolders(summaryFiles, summaryFolders);
  for (const missingPath of missingArchiveFolders) {
    addIssueToAll(
      [localIssues, issues],
      'warning',
      issueContext,
      `Folder \`${missingPath}/\` is not declared in the archive summary \`folders\` but is needed as a parent directory.`,
    );
  }

  return {
    id: archiveId || '(empty archive id)',
    nodeId: `archive:${archiveId || 'empty'}`,
    title: archiveId || '(empty archive id)',
    summarySource,
    summaryLoadedFrom: loadedSummaryFile,
    issues: localIssues,
    primaryFields: buildPrimaryFields([]),
    details: buildArchiveDetails({
      archiveRecord,
      archivePath: archivePathInfo.displayPath,
      archiveUsesLegacyExternalPath: archivePathInfo.usesLegacyExternalPath,
      archiveFile,
      summarySource,
      loadedSummaryFile,
      summaryFiles,
      summaryFolders,
      archiveBaseFilesUrl,
    }),
    summaryRecords,
    tree: buildTreeFromRecords(summaryRecords, `archive:${archiveId || 'empty'}`),
  };
}

function buildArchiveDetails({
  archiveRecord,
  archivePath,
  archiveUsesLegacyExternalPath,
  archiveFile,
  summarySource,
  loadedSummaryFile,
  summaryFiles,
  summaryFolders,
  archiveBaseFilesUrl,
}) {
  return [
    ...buildHashAndSizeDetails({
      hash: getString(archiveFile.hash),
      size: Number(archiveFile.size),
    }),
    { label: 'Description', value: getString(archiveRecord.description) || 'None' },
    { label: 'Format', value: getString(archiveRecord.format) || 'Unknown' },
    { label: 'Extract mode', value: getString(archiveRecord.extract) || 'Unknown' },
    { label: 'Target folder', value: archivePath || 'None', kind: 'code' },
    { label: 'Archive URL', value: getString(archiveFile.url) || 'Missing', kind: 'url' },
    { label: 'Summary source', value: summarySource },
    { label: 'Loaded summary URL', value: loadedSummaryFile || 'Not loaded', kind: 'url' },
    { label: 'Archive base_files_url', value: archiveBaseFilesUrl || 'None', kind: 'url' },
    buildExternalPathDetail(archiveRecord.path, archiveUsesLegacyExternalPath),
    {
      label: 'Summary counts',
      value: `${Object.keys(summaryFolders).length} folders, ${Object.keys(summaryFiles).length} files`,
    },
  ];
}

function buildFolderRecord({ scope, context, path, dbVersion, dbId, folder, tagLookup, issues }) {
  const folderRecord = isPlainObject(folder) ? folder : {};
  const pathInfo = normalizeDestinationPathForDisplay(path, dbVersion);
  validateDestinationPath(pathInfo.displayPath, 'folder', dbId, context, issues, path);

  const tagEntries = buildTagEntries(folderRecord.tags, tagLookup);

  return {
    id: `${scope}:folder:${path}`,
    kind: 'folder',
    downloadUrl: null,
    filterTags: buildFilterTagNames(folderRecord.tags, tagLookup),
    path: pathInfo.displayPath,
    name: leafName(pathInfo.displayPath, 'folder'),
    badge: 'DIR',
    primaryFields: buildPrimaryFields(tagEntries),
    details: [buildExternalPathDetail(folderRecord.path, pathInfo.usesLegacyExternalPath)],
  };
}

function buildFileRecord({
  scope,
  context,
  path,
  dbVersion,
  dbId,
  file,
  tagLookup,
  issues,
  baseFilesUrl,
}) {
  const fileRecord = isPlainObject(file) ? file : {};
  const pathInfo = normalizeDestinationPathForDisplay(path, dbVersion);
  validateDestinationPath(pathInfo.displayPath, 'file', dbId, context, issues, path);

  const explicitUrl = getString(fileRecord.url);
  const resolvedUrl =
    explicitUrl || resolveBasePathUrl(baseFilesUrl, pathInfo.displayPath) || null;
  const tagEntries = buildTagEntries(fileRecord.tags, tagLookup);
  const sizeBytes = normalizeRecordSize(fileRecord.size);

  if (!resolvedUrl) {
    addIssue(
      issues,
      'error',
      path,
      `File ${path} is missing \`url\` and no top-level \`base_files_url\` is available.`,
    );
  }

  return {
    id: `${scope}:file:${path}`,
    kind: 'file',
    sizeBytes,
    hash: getString(fileRecord.hash) || null,
    downloadUrl: resolvedUrl,
    filterTags: buildFilterTagNames(fileRecord.tags, tagLookup),
    path: pathInfo.displayPath,
    name: leafName(pathInfo.displayPath, 'file'),
    badge: 'FILE',
    primaryFields: buildPrimaryFields(tagEntries),
    details: [
      ...buildHashAndSizeDetails({
        hash: getString(fileRecord.hash),
        size: sizeBytes,
      }),
      ...buildDownloadDetails({
        explicitUrl,
        resolvedUrl,
        missingLabel: 'None',
      }),
      ...buildFileInstallDetails(fileRecord, pathInfo),
    ],
  };
}

function buildArchiveFolderRecord({
  archiveId,
  path,
  dbVersion,
  dbId,
  folder,
  tagLookup,
  issues,
  localIssues,
}) {
  const folderRecord = isPlainObject(folder) ? folder : {};
  const pathInfo = normalizeDestinationPathForDisplay(path, dbVersion);
  validateDestinationPath(
    pathInfo.displayPath,
    'folder',
    dbId,
    'archives.summary_inline.folders',
    issues,
    path,
  );

  const arcId = getString(folderRecord.arc_id);
  if (arcId && arcId !== archiveId) {
    addIssueToAll(
      [issues, localIssues],
      'error',
      archiveId || 'archive',
      `Archive folder ${path} has arc_id ${arcId}, expected ${archiveId}.`,
    );
  }

  const tagEntries = buildTagEntries(folderRecord.tags, tagLookup);

  return {
    id: `archive:${archiveId}:folder:${path}`,
    kind: 'folder',
    downloadUrl: null,
    filterTags: buildFilterTagNames(folderRecord.tags, tagLookup),
    path: pathInfo.displayPath,
    name: leafName(pathInfo.displayPath, 'folder'),
    badge: 'DIR',
    primaryFields: buildPrimaryFields(tagEntries),
    details: [
      { label: 'Archive ID', value: arcId || 'Missing', kind: 'code' },
      buildExternalPathDetail(folderRecord.path, pathInfo.usesLegacyExternalPath),
    ],
  };
}

function buildArchiveFileRecord({
  archiveId,
  path,
  dbVersion,
  dbId,
  file,
  archiveExtractMode,
  tagLookup,
  issues,
  localIssues,
  archiveBaseFilesUrl,
  databaseBaseFilesUrl,
}) {
  const wrapped = isPlainObject(file) ? file : {};
  const pathInfo = normalizeDestinationPathForDisplay(path, dbVersion);
  validateDestinationPath(
    pathInfo.displayPath,
    'file',
    dbId,
    'archives.summary_inline.files',
    issues,
    path,
  );

  const issueContext = archiveId || 'archive';
  const arcId = getString(wrapped.arc_id);
  const arcAt = getString(wrapped.arc_at);
  const isExtractAllArchive = archiveExtractMode === 'all';

  if (arcId && arcId !== archiveId) {
    addIssueToAll(
      [issues, localIssues],
      'error',
      issueContext,
      `Archive file ${path} has arc_id ${arcId}, expected ${archiveId}.`,
    );
  }

  if (arcAt) {
    validateArchiveMemberPath(arcAt, issues, issueContext);
  } else if (!isExtractAllArchive) {
    addIssue(issues, 'warning', issueContext, `Archive file ${path} is missing \`arc_at\`.`);
  }

  const explicitUrl = getString(wrapped.url);
  const tagEntries = buildTagEntries(wrapped.tags, tagLookup);
  const sizeBytes = normalizeRecordSize(wrapped.size);
  const resolvedUrl =
    explicitUrl ||
    resolveBasePathUrl(archiveBaseFilesUrl, pathInfo.displayPath) ||
    resolveBasePathUrl(databaseBaseFilesUrl, pathInfo.displayPath) ||
    null;

  return {
    id: `archive:${archiveId}:file:${path}`,
    kind: 'file',
    sizeBytes,
    hash: getString(wrapped.hash) || null,
    downloadUrl: resolvedUrl,
    filterTags: buildFilterTagNames(wrapped.tags, tagLookup),
    path: pathInfo.displayPath,
    name: leafName(pathInfo.displayPath, 'file'),
    badge: 'FILE',
    primaryFields: buildPrimaryFields(tagEntries),
    details: [
      ...buildHashAndSizeDetails({
        hash: getString(wrapped.hash),
        size: sizeBytes,
      }),
      { label: 'Archive ID', value: arcId || 'Missing', kind: 'code' },
      {
        label: 'Archive path',
        value: arcAt || (isExtractAllArchive ? 'Not required for extract-all' : 'Missing'),
        kind: 'code',
      },
      ...buildDownloadDetails({
        explicitUrl,
        resolvedUrl,
        missingLabel: 'Archive-only',
      }),
      ...buildFileInstallDetails(wrapped, pathInfo),
    ],
  };
}

// Puts each entry's tags in order of how rarely the database uses them, rarest first, so the tags
// that tell entries apart come first; tags used as often keep their order. The counts cover the
// whole database (its files, folders and archive entries), so filters do not change the order.
// Trees and filtered views share these lists, so they all follow it.
function sortTagsByRareness(records) {
  const tagLists = records
    .map((record) => record.primaryFields.find((field) => field.kind === 'tags')?.value)
    .filter(Array.isArray);
  const uses = new Map();
  for (const tags of tagLists) {
    for (const tag of tags) {
      uses.set(tag.key, (uses.get(tag.key) ?? 0) + 1);
    }
  }
  for (const tags of tagLists) {
    tags.sort((left, right) => uses.get(left.key) - uses.get(right.key));
  }
}

function buildPrimaryFields(tags) {
  const fields = [];

  if (Array.isArray(tags) && tags.length) {
    fields.push({ label: 'Tags', value: tags, kind: 'tags' });
  }

  return fields;
}

function buildFileInstallDetails(fileRecord, pathInfo) {
  return [
    { label: 'Overwrite', value: fileRecord.overwrite === false ? 'No' : 'Yes' },
    { label: 'Reboot', value: fileRecord.reboot === true ? 'Yes' : 'No' },
    buildExternalPathDetail(fileRecord.path, pathInfo.usesLegacyExternalPath),
    {
      label: 'Tangle',
      value: Array.isArray(fileRecord.tangle) && fileRecord.tangle.length ? fileRecord.tangle : ['None'],
    },
  ];
}

function buildExternalPathDetail(pathKind, usesLegacyExternalPath) {
  return {
    label: 'External path',
    value: getString(pathKind) === 'pext' || usesLegacyExternalPath ? 'Yes (pext)' : 'No',
  };
}

function buildHashAndSizeDetails({ hash, size }) {
  const details = [];

  if (hash) {
    details.push({ label: HASH_LABEL, value: hash, kind: 'code' });
  }

  if (Number.isFinite(size)) {
    details.push({
      label: 'Size',
      value: `${formatBytes(size)} (${size.toLocaleString()} bytes)`,
    });
  }

  return details;
}

function normalizeRecordSize(value) {
  const numericValue = Number(value);
  return Number.isFinite(numericValue) && numericValue >= 0 ? numericValue : null;
}

function collectInspectionFileSizes(inspection) {
  if (!inspection) {
    return [];
  }

  return collectInspectionFileRecords(inspection)
    .map((record) => record.sizeBytes)
    .filter((size) => Number.isFinite(size));
}

function countInspectionUnsizedFiles(inspection) {
  if (!inspection) {
    return 0;
  }

  return collectInspectionFileRecords(inspection).filter((record) => !Number.isFinite(record.sizeBytes))
    .length;
}

function collectInspectionFileRecords(inspection) {
  const filesystemFiles = Array.isArray(inspection.filesystemRecords)
    ? inspection.filesystemRecords.filter((record) => record.kind === 'file')
    : [];
  const archiveFiles = Array.isArray(inspection.archiveViews)
    ? inspection.archiveViews.flatMap((archive) =>
        Array.isArray(archive.summaryRecords)
          ? archive.summaryRecords.filter((record) => record.kind === 'file')
          : [],
      )
    : [];

  return [...filesystemFiles, ...archiveFiles];
}

// Builds the folder/file tree of a list of records (sorted in place). With `caseInsensitive`,
// paths that differ only in letter case share a node, which keeps the first record's names.
export function buildTreeFromRecords(records, scope, { caseInsensitive = false } = {}) {
  const root = {
    id: `${scope}:root`,
    childrenMap: new Map(),
  };

  for (const record of records.sort((left, right) => left.path.localeCompare(right.path))) {
    insertRecord(root, record, scope, caseInsensitive);
  }

  return finalizeTreeNode(root);
}

function insertRecord(root, record, scope, caseInsensitive) {
  const normalizedPath = trimTrailingSlash(record.path);
  const segments = normalizedPath.split('/').filter(Boolean);

  if (!segments.length) {
    return;
  }

  let current = root;

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const key = caseInsensitive ? segment.toLowerCase() : segment;
    const isLast = index === segments.length - 1;
    const missingFolderPath = segments.slice(0, index + 1).join('/');

    if (record.kind === 'file' && isLast) {
      current.childrenMap.set(key, {
        id: record.id,
        kind: 'file',
        downloadUrl: record.downloadUrl,
        name: segment,
        path: record.path,
        badge: record.badge,
        primaryFields: record.primaryFields,
        details: record.details,
        ...(record.dbId ? { dbId: record.dbId } : {}),
      });
      return;
    }

    let child = current.childrenMap.get(key);
    if (!child) {
      child = {
        id: `${scope}:missingfolder:${missingFolderPath}`,
        kind: 'folder',
        name: segment,
        path: `${missingFolderPath}/`,
        badge: 'DIR',
        downloadUrl: null,
        primaryFields: [],
        details: [
          { label: 'Destination', value: `${missingFolderPath}/`, kind: 'code' },
          { label: 'Role', value: 'Implicit parent folder' },
        ],
        childrenMap: new Map(),
      };
      current.childrenMap.set(key, child);
    }

    // Case-insensitive trees keep the first folder record for a path; others keep the last.
    if (record.kind === 'folder' && isLast && !child.fromRecord) {
      child.fromRecord = caseInsensitive;
      child.id = record.id;
      child.path = record.path;
      child.badge = record.badge;
      child.downloadUrl = record.downloadUrl;
      child.primaryFields = record.primaryFields;
      child.details = record.details;
    }

    current = child;
  }
}

function finalizeTreeNode(node) {
  const children = [...node.childrenMap.values()]
    .map((child) =>
      child.childrenMap
        ? {
            ...child,
            children: finalizeTreeNode(child).children,
          }
        : child,
    )
    .sort((left, right) => {
      if (left.kind !== right.kind) {
        return left.kind === 'folder' ? -1 : 1;
      }

      return left.name.localeCompare(right.name);
    });

  return {
    id: node.id,
    children,
  };
}

function buildTagLookup(dictionary) {
  const byIndex = new Map();
  const byName = new Map();

  for (const [name, index] of Object.entries(dictionary || {})) {
    const numericIndex = Number(index);
    if (!Number.isFinite(numericIndex)) {
      continue;
    }

    const bucket = byIndex.get(numericIndex) || [];
    bucket.push(name);
    byIndex.set(numericIndex, bucket);
    byName.set(normalizeTagName(name), numericIndex);
  }

  return {
    byIndex,
    byName,
  };
}

function buildTagEntries(rawTags, tagLookup) {
  if (!Array.isArray(rawTags)) {
    return [];
  }

  // `names` are the tag's names in the dictionary (several when it has aliases); `label` all of them.
  // `key` is the tag itself, however the entry names it: its dictionary number, else its name.
  return rawTags.map((tag, index) => {
    if (typeof tag === 'number') {
      const names = tagLookup.byIndex.get(tag) || [`#${tag}`];
      return {
        id: `tag:${index}:${tag}`,
        key: `index:${tag}`,
        label: names.join(' / '),
        names,
        rawLabel: String(tag),
      };
    }

    const label = String(tag);
    const dictionaryIndex = tagLookup.byName.get(normalizeTagName(label));

    return {
      id: `tag:${index}:${label}`,
      key: dictionaryIndex == null ? `name:${normalizeTagName(label)}` : `index:${dictionaryIndex}`,
      label,
      names: [label],
      rawLabel: dictionaryIndex == null ? null : String(dictionaryIndex),
    };
  });
}

function buildFilterTagNames(rawTags, tagLookup) {
  if (!Array.isArray(rawTags)) {
    return [];
  }

  const tags = rawTags.flatMap((tag) => {
    if (typeof tag === 'number') {
      return (tagLookup.byIndex.get(tag) || []).map((name) => normalizeTagName(name));
    }

    return normalizeTagName(tag);
  });

  return [...new Set(tags.filter(Boolean))];
}

function resolveBasePathUrl(baseUrl, path) {
  if (!baseUrl) {
    return null;
  }

  try {
    return new URL(path, ensureTrailingSlash(baseUrl)).toString();
  } catch {
    return null;
  }
}

function resolveUrl(url, baseUrl) {
  try {
    return new URL(url, baseUrl || undefined).toString();
  } catch {
    return null;
  }
}

function ensureTrailingSlash(value) {
  return value.endsWith('/') ? value : `${value}/`;
}

// A tag's name as FILTER compares it: lowercase, without `_` and `-`.
export function normalizeTagName(value) {
  return String(value).toLowerCase().replaceAll(/[_-]/g, '');
}

function parseDownloaderFilter(rawFilterInput) {
  const input = String(rawFilterInput || '').trim();
  if (!input) {
    return {
      rawInput: '',
      appliedInput: '',
      positiveTerms: new Set(),
      negativeTerms: new Set(),
      hasWarnings: false,
      hasError: false,
      isActive: false,
      isFiltering: false,
      issues: [],
    };
  }

  const issues = [];
  const rawTokens = input.split(/\s+/).filter(Boolean);
  const supportedTokens = [];
  const inheritedTokens = [];

  for (const token of rawTokens) {
    if (isInheritedFilterToken(token)) {
      inheritedTokens.push(token);
      continue;
    }

    supportedTokens.push(token);
  }

  if (inheritedTokens.length) {
    issues.push({
      level: 'warning',
      context: 'filter',
      message:
        `Inherited filter terms ${inheritedTokens.join(', ')} are not supported in this inspector and were ignored.`,
    });
  }

  const positiveTerms = new Set();
  const negativeTerms = new Set();

  for (const token of supportedTokens) {
    if (!isValidDownloaderFilterToken(token)) {
      issues.push({
        level: 'error',
        context: 'filter',
        message:
          `The filter term ${token} is not valid. Downloader would reject it, so the full view is shown instead.`,
      });
      return buildFailedFilterState(input, supportedTokens, positiveTerms, negativeTerms, issues);
    }

    const isNegative = token.startsWith('!');
    const normalizedTerm = normalizeTagName(token.slice(isNegative ? 1 : 0));
    if (!normalizedTerm || normalizedTerm === 'none') {
      issues.push({
        level: 'error',
        context: 'filter',
        message:
          `The filter term ${token} is not supported by Downloader, so the full view is shown instead.`,
      });
      return buildFailedFilterState(input, supportedTokens, positiveTerms, negativeTerms, issues);
    }

    if (isNegative) {
      negativeTerms.add(normalizedTerm);
    } else {
      positiveTerms.add(normalizedTerm);
    }
  }

  if (negativeTerms.has('all') && positiveTerms.size) {
    issues.push({
      level: 'error',
      context: 'filter',
      message:
        'The filter term `!all` cannot be combined with positive terms. Downloader would reject it, so the full view is shown instead.',
    });
    return buildFailedFilterState(input, supportedTokens, positiveTerms, negativeTerms, issues);
  }

  const isActive = positiveTerms.size > 0 || negativeTerms.size > 0;
  return {
    rawInput: input,
    appliedInput: supportedTokens.join(' '),
    positiveTerms,
    negativeTerms,
    hasWarnings: issues.some((issue) => issue.level === 'warning'),
    hasError: false,
    isActive,
    isFiltering: isActive,
    issues,
  };
}

function buildFailedFilterState(rawInput, supportedTokens, positiveTerms, negativeTerms, issues) {
  return {
    rawInput,
    appliedInput: supportedTokens.join(' '),
    positiveTerms: new Set(positiveTerms),
    negativeTerms: new Set(negativeTerms),
    hasWarnings: issues.some((issue) => issue.level === 'warning'),
    hasError: true,
    isActive: false,
    isFiltering: false,
    issues,
  };
}

function isInheritedFilterToken(token) {
  return /^\[[^\]]+\]$/u.test(String(token).trim());
}

function isValidDownloaderFilterToken(token) {
  return /^!?[a-z0-9][a-z0-9_-]*$/iu.test(String(token).trim());
}

function recordMatchesDownloaderFilter(record, filterState) {
  const filterTags = new Set(Array.isArray(record?.filterTags) ? record.filterTags : []);
  const matchesNegativeTags = intersectsSet(filterTags, filterState.negativeTerms);
  const includesAll = filterState.positiveTerms.has('all');
  const excludesAll = filterState.negativeTerms.has('all');
  const isUntagged = filterTags.size === 0;
  const isEssential = filterTags.has('essential');
  const includesByDefault = isUntagged ? !excludesAll : isEssential && !filterState.negativeTerms.has('essential');

  let included = includesByDefault;
  if (!included && filterState.positiveTerms.size) {
    included = includesAll || intersectsSet(filterTags, filterState.positiveTerms);
  } else if (!included && !filterState.positiveTerms.size) {
    included = true;
  }

  if (!included) {
    return false;
  }

  if (matchesNegativeTags) {
    return false;
  }

  if (excludesAll && !isEssential) {
    return false;
  }

  return true;
}

function intersectsSet(left, right) {
  if (!left.size || !right.size) {
    return false;
  }

  for (const value of left) {
    if (right.has(value)) {
      return true;
    }
  }

  return false;
}

function countRecordsByKind(records, kind) {
  return records.filter((record) => record.kind === kind).length;
}

function countInspectionResultRecords(filesystemRecords, archiveViews) {
  const archiveSummaryRecords = archiveViews.flatMap((archive) =>
    Array.isArray(archive.summaryRecords) ? archive.summaryRecords : [],
  );

  return {
    files: countRecordsByKind(filesystemRecords, 'file') + countRecordsByKind(archiveSummaryRecords, 'file'),
    folders:
      countRecordsByKind(filesystemRecords, 'folder') +
      countRecordsByKind(archiveSummaryRecords, 'folder'),
    archives: archiveViews.length,
  };
}

function buildInspectionFilterSummary(filterState, resultCounts) {
  return {
    rawInput: filterState.rawInput,
    appliedInput: filterState.appliedInput,
    positiveTerms: [...filterState.positiveTerms],
    negativeTerms: [...filterState.negativeTerms],
    isActive: filterState.isActive,
    isFiltering: filterState.isFiltering,
    hasWarnings: filterState.hasWarnings,
    hasError: filterState.hasError,
    resultCounts,
  };
}

function buildDownloadDetails({ explicitUrl, resolvedUrl, missingLabel }) {
  /** @type {{ label: string, value: string, kind?: string }[]} */
  const fields = [
    {
      label: 'Download URL',
      value: resolvedUrl || missingLabel,
      kind: resolvedUrl ? 'url' : undefined,
    },
  ];

  if (explicitUrl) {
    fields.push({ label: URL_SOURCE_LABEL, value: 'Explicit `url` field' });
  } else if (resolvedUrl) {
    fields.push({ label: URL_SOURCE_LABEL, value: DERIVED_URL_SOURCE });
  }

  return fields;
}

function normalizeDestinationPathForDisplay(path, dbVersion) {
  const rawPath = typeof path === 'string' ? path : '';

  if (dbVersion === 0 && rawPath.startsWith('|')) {
    return {
      displayPath: rawPath.slice(1),
      usesLegacyExternalPath: true,
    };
  }

  return {
    displayPath: rawPath,
    usesLegacyExternalPath: false,
  };
}

function addIssue(list, level, context, message) {
  list.push({
    id: `${level}:${context}:${list.length}`,
    level,
    context,
    message,
  });
}

function addIssueToAll(lists, level, context, message) {
  for (const list of lists) {
    addIssue(list, level, context, message);
  }
}

function validateDestinationPath(path, kind, dbId, context, issues, itemLabel) {
  if (context === 'archives.target_folder' && (path === '.' || path === './')) {
    return path;
  }

  const normalized = normalizeDestinationPath(path, kind, dbId);
  if (!normalized.ok) {
    addIssue(
      issues,
      'error',
      itemLabel,
      `${context} path ${path} is invalid: ${normalized.reason}.`,
    );
    return null;
  }

  return normalized.value;
}

function validateArchiveMemberPath(path, issues, context) {
  const normalized = normalizeRelativePath(path, 'file-or-folder');
  if (!normalized.ok) {
    addIssue(
      issues,
      'error',
      context,
      `Archive member path ${path} is invalid: ${normalized.reason}.`,
    );
  }

  return normalized.ok ? normalized.value : null;
}

function normalizeDestinationPath(path, kind, dbId) {
  if (typeof path !== 'string') {
    return { ok: false, reason: 'path should be a string' };
  }

  if (path === '' || path.startsWith('/') || path.startsWith('.') || path.startsWith('\\')) {
    return { ok: false, reason: 'path should be valid' };
  }

  if (kind === 'file' && path.endsWith('/')) {
    return { ok: false, reason: 'file path must not end with /' };
  }

  const trimmed = trimTrailingSlash(path);
  const lowerPath = trimmed.toLowerCase();
  const parts = lowerPath.split('/');

  if (EXCEPTIONAL_PATHS.has(lowerPath)) {
    return { ok: true, value: trimmed };
  }

  if (
    dbId === DISTRIBUTION_MISTER_DB_ID &&
    DISTRIBUTION_MISTER_EXCEPTIONAL_PATHS.has(lowerPath)
  ) {
    return { ok: true, value: trimmed };
  }

  if (INVALID_PATHS.has(lowerPath)) {
    return { ok: false, reason: 'path should not be illegal' };
  }

  if (
    dbId !== DISTRIBUTION_MISTER_DB_ID &&
    NO_DISTRIBUTION_MISTER_INVALID_PATHS.has(lowerPath)
  ) {
    return { ok: false, reason: 'path is only valid for distribution_mister' };
  }

  if (parts.length === 1 && lowerPath.startsWith('downloader_') && lowerPath.endsWith('.ini')) {
    return { ok: false, reason: 'path should not be illegal' };
  }

  if (!parts.length || parts.includes('..') || INVALID_ROOT_FOLDERS.has(parts[0])) {
    return { ok: false, reason: "path can't contain root folders" };
  }

  return { ok: true, value: trimmed };
}

function normalizeRelativePath(path, kind) {
  if (typeof path !== 'string' || path.length === 0) {
    return { ok: false, reason: 'path must not be empty' };
  }

  if (path.startsWith('/') || path.startsWith('\\') || path.startsWith('.')) {
    return { ok: false, reason: 'path must be relative' };
  }

  if (kind === 'file' && path.endsWith('/')) {
    return { ok: false, reason: 'file path must not end with /' };
  }

  const trimmed = trimTrailingSlash(path);
  if (!trimmed) {
    return { ok: false, reason: 'path must not be empty' };
  }

  const segments = trimmed.split('/');
  if (segments.some((segment) => segment.length === 0)) {
    return { ok: false, reason: 'path must not contain empty segments' };
  }

  if (segments.includes('..')) {
    return { ok: false, reason: 'path must not contain .. segments' };
  }

  return { ok: true, value: trimmed };
}

function leafName(path, kind) {
  const normalized = trimTrailingSlash(path);
  const segments = normalized.split('/');
  const name = segments[segments.length - 1];

  if (kind === 'folder' && !name) {
    return normalized;
  }

  return name || normalized;
}

function findMissingParentFolders(files, folders) {
  const declaredFolders = new Set(
    Object.keys(folders).map((path) => trimTrailingSlash(path)),
  );

  const requiredParents = new Set();

  for (const path of [...Object.keys(files), ...Object.keys(folders)]) {
    const segments = trimTrailingSlash(path).split('/').filter(Boolean);
    for (let depth = 1; depth < segments.length; depth += 1) {
      requiredParents.add(segments.slice(0, depth).join('/'));
    }
  }

  const missing = [];
  for (const parent of [...requiredParents].sort()) {
    if (!declaredFolders.has(parent)) {
      missing.push(parent);
    }
  }

  return missing;
}

function trimTrailingSlash(path) {
  return String(path || '').replace(/\/+$/, '');
}

function getString(value) {
  return typeof value === 'string' && value.length ? value : null;
}

function asRecord(value) {
  return isPlainObject(value) ? value : {};
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
