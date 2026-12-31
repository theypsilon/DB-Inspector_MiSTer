import { HASH_LABEL, formatBytes } from './database.js';

/** @import { ActiveFilter, DatabaseSource, EntryCounts, StorageSummary, TextField } from './database.js' */
/** @import { CombinedView } from './combine.js' */
/** @import { Comparison } from './compare.js' */

export const FILTER_INPUT_DEBOUNCE_MS = 600;
export const DEFAULT_CLUSTER_SIZE_BYTES = 128 * 1024;
// The hint next to the cluster size.
export const CLUSTER_SIZE_TIP =
  'SD cards over 32 GB are usually formatted with 128 KB clusters (exFAT default). ' +
  'Cards of 32 GB or smaller typically use 32 KB clusters (FAT32 default).';
export const CLUSTER_SIZE_OPTIONS = [4096, 8192, 16384, 32768, 65536, 131072, 262144, 524288, 1048576];
// Up to this many combined databases, the page shows each one in full: a card each, and the filter
// each one gets. With more, it lists them compactly.
export const COMBINED_DATABASES_IN_FULL_MAX = 3;
// Screens where tree rows stack their heading (app.css's 960px rule): there a file's tags are left to
// its details (see rowTagsHidden).
export const NARROW_SCREEN_QUERY = '(max-width: 960px)';
// Phones (app.css's 720px rules): there a tree row's heading is its name until its details show, and a
// tap on the row shows them (see TreeEntryRow).
export const PHONE_SCREEN_QUERY = '(max-width: 720px)';
export const isTouchDevice = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0);

const TOOLTIP_FLIP_THRESHOLD_PX = 80;

/** @param {ActiveFilter | null | undefined} activeFilter */
export function buildFilterSummaryCopy(activeFilter) {
  if (!activeFilter) {
    return 'Showing the full database.';
  }

  if (activeFilter.hasError) {
    return 'The current filter is invalid, so the full database is shown.';
  }

  const { files, folders, archives } = activeFilter.resultCounts;
  if (!activeFilter.isFiltering) {
    return `Showing the full database: ${files} files, ${folders} folders, ${archives} archives.`;
  }

  return `Showing ${files} files, ${folders} folders, and ${archives} archives for this filter.`;
}

/** @param {StorageSummary | null} storageSummary */
export function buildRawByteHoverCopy(storageSummary) {
  if (!storageSummary) {
    return '';
  }

  const suffix = storageSummary.unsizedFileCount
    ? ` ${storageSummary.unsizedFileCount.toLocaleString()} file${
        storageSummary.unsizedFileCount === 1 ? ' has' : 's have'
      } no declared size and ${storageSummary.unsizedFileCount === 1 ? 'is' : 'are'} excluded.`
    : '';

  return `Raw file sizes: ${formatBytes(storageSummary.rawBytes)}\n${storageSummary.rawBytes.toLocaleString()} bytes${suffix}`;
}

/** @param {{ dataTransfer: DataTransfer | null }} event */
export function isFileDragEvent(event) {
  const types = Array.from(event.dataTransfer?.types ?? []);
  return types.includes('Files');
}

// Like Promise.allSettled over `task(item)` for each item, running at most `limit` tasks at a time.
// `onSettled` receives the number of tasks settled so far.
/**
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<R>} task
 * @param {(settledCount: number) => void} [onSettled]
 * @returns {Promise<PromiseSettledResult<R>[]>}
 */
export async function settleWithConcurrency(items, limit, task, onSettled = () => {}) {
  /** @type {PromiseSettledResult<R>[]} */
  const results = new Array(items.length);
  let nextIndex = 0;
  let settledCount = 0;

  async function work() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      try {
        results[index] = { status: 'fulfilled', value: await task(items[index]) };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
      settledCount += 1;
      onSettled(settledCount);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, work));
  return results;
}

/**
 * Runs `callback` once the page has drawn, or `delay` milliseconds after it has.
 * @param {() => void} callback
 * @param {number} [delay]
 */
export function runAfterNextPaint(callback, delay = 0) {
  window.requestAnimationFrame(() => {
    window.setTimeout(() => {
      callback();
    }, delay);
  });
}

/** @param {Pick<DatabaseSource, 'requestedUrl' | 'sourceLabel'>} source */
export function extractGitHubRepo(source) {
  const url = source.requestedUrl || source.sourceLabel;
  if (!url) return null;
  let match = url.match(/raw\.githubusercontent\.com\/([^/]+\/[^/]+)/);
  if (match) return match[1];
  match = url.match(/github\.com\/([^/]+\/[^/]+)/);
  if (match) return match[1].replace(/\.git$/, '');
  return null;
}

/**
 * Tooltips open above their anchor, and below it when the anchor is near the top of the viewport.
 * @param {Element} element
 * @param {{ top: number }} [rect]
 */
export function updateTooltipPlacement(element, rect = element.getBoundingClientRect()) {
  element.classList.toggle('tooltip-below', rect.top < TOOLTIP_FLIP_THRESHOLD_PX);
}

/**
 * Ranges for every occurrence of `query` (already lowercased) in the text under `root`, for
 * CSS custom highlights. `firstMatchPerNode` keeps only the first occurrence in each text node.
 * @param {Node} root
 * @param {string} query
 * @param {{ firstMatchPerNode?: boolean }} [options]
 */
export function collectTextMatchRanges(root, query, { firstMatchPerNode = false } = {}) {
  /** @type {Range[]} */
  const ranges = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let textNode = walker.nextNode();
  while (textNode) {
    const text = /** @type {string} */ (textNode.textContent).toLowerCase();
    let position = 0;
    while (position < text.length) {
      const index = text.indexOf(query, position);
      if (index === -1) break;
      const range = new Range();
      range.setStart(textNode, index);
      range.setEnd(textNode, index + query.length);
      ranges.push(range);
      if (firstMatchPerNode) break;
      position = index + query.length;
    }
    textNode = walker.nextNode();
  }
  return ranges;
}

/** @param {Pick<CombinedView, 'resultCounts' | 'isFiltering' | 'databases'>} view */
export function buildCombinedFilterSummaryCopy({ resultCounts, isFiltering, databases }) {
  const { files, folders, archives } = resultCounts;
  if (isFiltering) {
    return `Showing ${files} files, ${folders} folders, and ${archives} archives for these filters.`;
  }

  return `Showing all ${databases.length} databases: ${files} files, ${folders} folders, ${archives} archives.`;
}

/**
 * The same for compared databases, which share one FILTER.
 * @param {Pick<Comparison, 'summary' | 'isFiltering' | 'hasFilterError'>} comparison
 */
export function buildComparisonSummaryCopy({ summary, isFiltering, hasFilterError }) {
  if (hasFilterError) {
    return 'The current filter is invalid, so the full databases are compared.';
  }

  const files = summary.files.total;
  const folders = summary.folders.total;
  const archives = summary.archives.total;
  if (isFiltering) {
    return `Comparing ${files} files, ${folders} folders, and ${archives} archives for this filter.`;
  }

  return `Comparing the full databases: ${files} files, ${folders} folders, ${archives} archives.`;
}

/** What a database's card says it holds. @param {EntryCounts} counts */
export function formatCounts(counts) {
  return (
    `${counts.files.toLocaleString()} files, ` +
    `${counts.folders.toLocaleString()} folders, ` +
    `${counts.archives.toLocaleString()} archives`
  );
}

// The Linux system a database installs: its version, and the hash of its file, which together say
// whether two databases install the same one.
/** @param {{ version: string | null, hash: string | null } | null} linux */
export function nameLinux(linux) {
  return [linux?.version, linux?.hash].filter(Boolean).join(' · ') || (linux ? 'Unnamed' : 'None');
}

/** @typedef {{ version: string | null, hash: string | null, size: number | null, url: string | null }} Linux */

// The Linux a database installs, in one short field, and none for a database without one.
/**
 * @param {Linux | null} linux
 * @returns {TextField[]}
 */
export function linuxFields(linux) {
  if (!linux) {
    return [];
  }

  const version = linux.version ?? 'Missing';
  return [{ label: 'Linux version', value: linux.size === null ? version : `${version} · ${formatBytes(linux.size)}` }];
}

// The file it comes in, too long for the page to say it unless Detailed is on.
/**
 * @param {Linux} linux
 * @returns {TextField[]}
 */
export function linuxFileFields({ hash, url }) {
  return [
    { label: HASH_LABEL, value: hash ?? 'Missing', kind: hash ? 'code' : undefined },
    { label: 'Download URL', value: url ?? 'Missing', kind: 'url' },
  ];
}

// The line that says a source was not read from its own URL: through the release mirror, or from the
// database read in its place. Nothing for the others.
/**
 * @param {Pick<DatabaseSource, 'readThrough' | 'standInUrl' | 'requestedUrl'> | null | undefined} source
 * @returns {TextField[]}
 */
export function readThroughFields(source) {
  if (source?.standInUrl) {
    const { hostname } = new URL(/** @type {string} */ (source.requestedUrl));
    return [{ label: 'Read from', value: `${source.standInUrl}, since ${hostname} does not let websites read its database` }];
  }

  return source?.readThrough
    ? [{ label: 'Read through', value: `${source.readThrough}, since GitHub does not let websites read release downloads` }]
    : [];
}
