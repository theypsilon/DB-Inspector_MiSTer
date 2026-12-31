import {
  DERIVED_URL_SOURCE,
  HASH_LABEL,
  URL_SOURCE_LABEL,
  formatBytes,
  normalizeTagName,
  summarizeInspectionStorage,
} from './database.js';
import { normalizeFilterPromptValue, resolveEffectiveDefaultFilter } from './filterDefaults.js';
import { UNSET_FILTER, addIncomingDatabaseFilters } from './combinedFilters.js';
import { formatCounts, nameLinux, readThroughFields } from './utils.js';

/** @import { CSSProperties } from 'react' */
/** @import { ArchiveView, EntryTag, FilteredInspection, Inspection, Issue, TagsField, TextField, TreeNode } from './database.js' */
/** @import { CombinedFilters, SessionDatabase } from './combinedFilters.js' */
/** @import { FilterValue } from './filterDefaults.js' */
/** @import { LinkSession } from './urlState.js' */

// Compares databases: their filtered trees are merged into one, where each file, folder and archive
// says which databases have it and what differs between them. Two databases show as a diff does, the
// first one's side in red with − and the second one's in green with +. Among three or four, each has a
// letter instead of a sign, and the last ones are yellow and blue. Nothing here is made for two of them: a
// database is a side by its place, and any set of sides is a group (see SideGroup).

// How many databases Compare takes at once: as many as there are letters below and colors in the
// themes (--side-a to --side-d in app.css).
export const MAX_COMPARED_DATABASES = 4;

/**
 * What a comparison shows: only what differs; of what the databases have in common, only what is modified (or
 * only the files or the folders that are), or only what is the same; or everything (see onlyDifferences,
 * onlyModified and onlySame).
 * @typedef {'differences' | 'modified' | 'modified-files' | 'modified-folders' | 'same' | 'all'} CompareMode
 */

const PLACES = ['first', 'second', 'third', 'fourth'];
const LETTERS = ['A', 'B', 'C', 'D'];
const MARKS_OF_TWO = ['−', '+'];
// The mark of what every database has, but not alike.
export const CHANGED_MARK = '≠';

/** @param {number} count */
export function canCompareCount(count) {
  return count >= 2 && count <= MAX_COMPARED_DATABASES;
}

/** How the page writes a number of compared databases. @param {number} count */
export function countInWords(count) {
  return ['none', 'one', 'two', 'three', 'four'][count];
}

/** How the page writes how many databases can be compared. */
export const COMPARABLE_COUNT_IN_WORDS = `two to ${countInWords(MAX_COMPARED_DATABASES)}`;

/**
 * One of the compared databases.
 * @typedef {object} ComparedSide
 * @property {number} index Its place, from 0.
 * @property {string} dbId
 * @property {string} name What it is called: its db_id, with its place when another has the same one.
 * @property {string} mark
 */

/**
 * @param {string[]} dbIds
 * @returns {ComparedSide[]}
 */
export function describeSides(dbIds) {
  return nameDatabases(dbIds).map((name, index) => ({
    index,
    dbId: dbIds[index],
    name,
    mark: (dbIds.length === 2 ? MARKS_OF_TWO : LETTERS)[index],
  }));
}

/**
 * What each of some databases is called: its db_id, with its place when others share it, as versions
 * of the same database do.
 * @param {string[]} dbIds
 */
export function nameDatabases(dbIds) {
  return dbIds.map((dbId, index) =>
    dbIds.filter((other) => other === dbId).length > 1 ? `${dbId} (${PLACES[index]})` : dbId,
  );
}

/**
 * Some of the compared databases: those that have an entry, or the same value for it.
 * @typedef {object} SideGroup
 * @property {string} key Their places: '0', '1', '02'.
 * @property {ComparedSide[]} sides
 * @property {boolean} all Whether they are every compared database.
 * @property {string} mark
 * @property {string} label Their names.
 * @property {CSSProperties} colors The colors of what only they have, as CSS variables:
 *   --diff-row for a row, --diff for a value or a mark, and --on-diff for its text.
 */

/** Finds the group of some sides, by their places as bits (see createSideGroups). @typedef {(mask: number) => SideGroup} GroupOf */

/** "a, b and c". @param {string[]} names */
export function joinNames(names) {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** A group's colors: its side's, or, for several, a stripe of each. @param {ComparedSide[]} sides */
function sideColors(sides) {
  const letters = sides.map(({ index }) => LETTERS[index].toLowerCase());
  /** @param {string} suffix */
  const stripes = (suffix) =>
    letters.length === 1
      ? `var(--side-${letters[0]}${suffix})`
      : `linear-gradient(90deg, ${letters
          .map((letter, index) => `var(--side-${letter}${suffix}) ${(100 * index) / letters.length}% ${(100 * (index + 1)) / letters.length}%`)
          .join(', ')})`;
  return /** @type {CSSProperties} */ (
    Object.freeze({
      '--diff-row': stripes('-row'),
      '--diff': stripes(''),
      '--on-diff': letters.length === 1 ? `var(--on-side-${letters[0]})` : 'var(--ink)',
    })
  );
}

/**
 * The groups of `sides`, each made once, by their places as bits: 1 for the first, 2 for the second,
 * 3 for both.
 * @param {ComparedSide[]} sides
 * @returns {GroupOf}
 */
export function createSideGroups(sides) {
  /** @type {Map<number, SideGroup>} */
  const groups = new Map();
  return (mask) => {
    let group = groups.get(mask);
    if (!group) {
      const members = sides.filter(({ index }) => mask & (1 << index));
      group = {
        key: members.map(({ index }) => index).join(''),
        sides: members,
        all: members.length === sides.length,
        mark: members.map(({ mark }) => mark).join(''),
        label: joinNames(members.map(({ name }) => name)),
        colors: sideColors(members),
      };
      groups.set(mask, group);
    }
    return group;
  };
}

/**
 * How some entries compare.
 * @typedef {object} DifferenceTally
 * @property {number} total
 * @property {number} same In every database, alike.
 * @property {number} changed In every database, but not alike.
 * @property {{ group: SideGroup, count: number }[]} partial Missing from some databases, by those that have them.
 */

/**
 * A field of an entry's description whose value is not the same in every database that has the
 * entry, with each value and the databases that have it. A `minor` one does not make the entry
 * differ (see isMinorDifference).
 * @typedef {object} DifferingField
 * @property {string} label
 * @property {boolean} minor
 * @property {{ group: SideGroup, field: TextField }[]} versions
 * @property {undefined} [value] Each version has its own.
 * @property {undefined} [kind]
 */

/**
 * What a merged file, folder or archive says of the comparison, in its `comparison`.
 * @typedef {object} EntryComparison
 * @property {'same' | 'changed' | 'partial'} status `partial` is missing from some databases.
 * @property {SideGroup} group The databases that have it.
 * @property {readonly DifferingField[]} differences What differs in its description, but for its tags.
 * @property {readonly TagsField[]} tagDifferences Its tags that not every database that has it gives it, as a
 *   field of their own, each with its `group`. Empty when they all give it the same.
 * @property {DifferenceTally | null} inside How what is inside a folder or an archive compares.
 */

/**
 * A file or a folder of compared databases.
 * @typedef {Omit<TreeNode, 'details' | 'children' | 'dbId' | 'comparison'> & {
 *   details: (TextField | DifferingField)[],
 *   children?: ComparedNode[],
 *   dbId?: undefined,
 *   comparison: EntryComparison,
 * }} ComparedNode
 */

/**
 * An archive of compared databases.
 * @typedef {Pick<ArchiveView, 'id' | 'nodeId' | 'title' | 'issues'> & {
 *   primaryFields: (TagsField | TextField)[],
 *   details: (TextField | DifferingField)[],
 *   tree: { id: string, children: ComparedNode[] },
 *   dbId?: undefined,
 *   comparison: EntryComparison,
 * }} ComparedArchive
 */

/** What the page's lists show, compared or not. @typedef {TreeNode | ComparedNode} ShownNode */
/** @typedef {ArchiveView | ComparedArchive} ShownArchive */

/**
 * The compared databases as one view.
 * @typedef {object} Comparison
 * @property {(ComparedSide & { group: SideGroup, view: FilteredInspection })[]} sides
 * @property {{ id: string, children: ComparedNode[] }} filesystemTree
 * @property {ComparedArchive[]} archiveViews
 * @property {Issue[]} issues
 * @property {{ files: DifferenceTally, folders: DifferenceTally, archives: DifferenceTally }} summary
 * @property {boolean} isFiltering
 * @property {boolean} hasFilterError
 * @property {boolean} [withoutRuns] Whether its rows make no runs (see treeRuns.js).
 */

/**
 * What is merged: a file or a folder, or an archive, which has neither kind nor name.
 * @typedef {TreeNode | (ArchiveView & { kind?: undefined, name?: undefined })} MergedEntry
 */
/**
 * An entry of one of the databases that have it, by its place (`index`), also as a bit (see createSideGroups).
 * @template {MergedEntry} [T=MergedEntry]
 * @typedef {{ bit: number, index: number, entry: T }} HeldEntry
 */
/** @typedef {{ tagFields: TagsField[], tagDifferences: TagsField[] }} MergedTags */

/** @type {readonly never[]} */
const NO_DIFFERENCES = Object.freeze([]);
const UNCHANGED_DESCRIPTION = Object.freeze({ differences: NO_DIFFERENCES, tagDifferences: NO_DIFFERENCES });

/**
 * Merges the filtered views of the compared databases, in order ([{ dbId, view }], see
 * applyInspectionFilter), into one view, in the shape the page's sections read.
 *
 * Entries are matched by path and kind, ignoring letter case, as the SD card does: a file and a
 * folder at one path are two entries. Archives are matched by id.
 * @param {{ dbId: string, view: FilteredInspection }[]} entries
 * @returns {Comparison}
 */
export function compareDatabaseViews(entries) {
  const views = entries.map(({ view }) => view);
  const sides = describeSides(entries.map(({ dbId }) => dbId));
  const groupOf = createSideGroups(sides);
  const everySide = (1 << sides.length) - 1;
  const mergeTags = createTagMerger(views, sides, groupOf);

  /**
   * Counts of entries by what they are: at 0 those that changed, and at each group of sides (as in
   * createSideGroups) those only it has, so the ones every side has alike are at `everySide`.
   * @returns {number[]}
   */
  const newCounts = () => new Array(everySide + 1).fill(0);
  const totals = { files: newCounts(), folders: newCounts(), archives: newCounts() };
  const partialGroups = Array.from({ length: everySide - 1 }, (_, index) => index + 1).sort(
    (left, right) => groupOf(left).sides.length - groupOf(right).sides.length || left - right,
  );
  /**
   * @param {number[]} counts
   * @returns {DifferenceTally}
   */
  const tallyOf = (counts) => ({
    total: counts.reduce((sum, count) => sum + count, 0),
    same: counts[everySide],
    changed: counts[0],
    partial: partialGroups.filter((mask) => counts[mask]).map((mask) => ({ group: groupOf(mask), count: counts[mask] })),
  });

  /**
   * What the sides that have an entry say of it: `described` by side, null where it is missing.
   * @template {MergedEntry} T
   * @param {(T | null)[]} described
   */
  function mergeDescription(described) {
    /** @type {HeldEntry<T>[]} */
    const held = [];
    described.forEach((entry, index) => {
      if (entry) {
        held.push({ bit: 1 << index, index, entry });
      }
    });
    const mask = held.reduce((bits, { bit }) => bits | bit, 0);
    const [{ entry: first }] = held;
    const description =
      held.length === 1
        ? { primaryFields: first.primaryFields, details: first.details, ...UNCHANGED_DESCRIPTION }
        : mergeFields(held, mask);
    /** @type {EntryComparison['status']} */
    const status = mask !== everySide ? 'partial' : isModified(description) ? 'changed' : 'same';
    return { first, mask, description, status };
  }

  /**
   * @param {HeldEntry[]} held
   * @param {number} mask
   */
  function mergeFields(held, mask) {
    const { tagFields, tagDifferences } = mergeTags(held, mask);
    const otherFields = held[0].entry.primaryFields.filter(({ kind }) => kind !== 'tags');
    const details = mergeDetails(held, groupOf);
    return {
      primaryFields: [...tagFields, ...otherFields],
      details,
      differences: /** @type {DifferingField[]} */ (details.filter((field) => field.versions && !field.minor)),
      tagDifferences,
    };
  }

  /**
   * Merges one level of the trees: `levels` holds each side's entries, undefined where it has no
   * such folder. Returns the merged entries, in a tree's order, and the counts of all of them and of
   * what is inside.
   * @param {(TreeNode[] | undefined)[]} levels
   * @returns {{ children: ComparedNode[], counts: number[] }}
   */
  function mergeLevel(levels) {
    const heldTwice = findNamesHeldTwice(levels);
    /** @type {Map<string, (TreeNode | null)[]>} */
    const merged = new Map();
    levels.forEach((nodes, index) => {
      for (const node of nodes ?? []) {
        const name = nameKey(node);
        const key = heldTwice.has(name) ? `${name}\n${node.name}` : name;
        let versions = merged.get(key);
        if (!versions) {
          versions = new Array(sides.length).fill(null);
          merged.set(key, versions);
        }
        versions[index] = node;
      }
    });

    const counts = newCounts();
    /** @type {ComparedNode[]} */
    const children = [];
    for (const versions of merged.values()) {
      const { node, status, mask, inside } = mergeNode(versions);
      children.push(node);
      counts[status === 'changed' ? 0 : mask] += 1;
      inside?.forEach((count, bucket) => {
        counts[bucket] += count;
      });
    }
    if (levels.filter((nodes) => nodes?.length).length > 1) {
      children.sort(compareNodes);
    }
    return { children, counts };
  }

  /**
   * @param {(TreeNode | null)[]} versions
   * @returns {{ node: ComparedNode, status: EntryComparison['status'], mask: number, inside: number[] | null }}
   */
  function mergeNode(versions) {
    const { first, mask, description, status } = mergeDescription(versions);
    const { differences, tagDifferences, ...fields } = description;
    const isFolder = first.kind === 'folder';
    const level = isFolder ? mergeLevel(versions.map((node) => node?.children)) : null;
    totals[isFolder ? 'folders' : 'files'][status === 'changed' ? 0 : mask] += 1;
    return {
      node: {
        id: first.id,
        kind: first.kind,
        name: first.name,
        path: first.path,
        badge: first.badge,
        downloadUrl: sharedDownloadUrl(/** @type {TreeNode[]} */ (versions.filter(Boolean)), differences),
        ...fields,
        ...(level ? { children: level.children } : {}),
        comparison: { status, group: groupOf(mask), differences, tagDifferences, inside: level ? tallyOf(level.counts) : null },
      },
      status,
      mask,
      inside: level?.counts ?? null,
    };
  }

  /**
   * @param {(ArchiveView | null)[]} versions
   * @returns {ComparedArchive}
   */
  function mergeArchive(versions) {
    const { first, mask, description, status } = mergeDescription(versions);
    const { differences, tagDifferences, ...fields } = description;
    const { children, counts } = mergeLevel(versions.map((archive) => archive?.tree.children));
    totals.archives[status === 'changed' ? 0 : mask] += 1;
    return {
      id: first.id,
      nodeId: first.nodeId,
      title: first.title,
      ...fields,
      issues: mergeIssues(versions.map((archive) => archive?.issues), groupOf, mask),
      tree: { id: first.tree.id, children },
      comparison: { status, group: groupOf(mask), differences, tagDifferences, inside: tallyOf(counts) },
    };
  }

  const filesystem = mergeLevel(views.map((view) => view.filesystemTree.children));
  /** @type {Map<string, (ArchiveView | null)[]>} */
  const archivesById = new Map();
  views.forEach((view, index) => {
    for (const archive of view.archiveViews) {
      /** @type {(ArchiveView | null)[]} */
      const versions = archivesById.get(archive.id) ?? new Array(sides.length).fill(null);
      versions[index] = archive;
      archivesById.set(archive.id, versions);
    }
  });
  const archiveViews = [...archivesById.values()]
    .map(mergeArchive)
    .sort((left, right) => left.title.localeCompare(right.title));

  return {
    sides: sides.map((side, index) => ({ ...side, group: groupOf(1 << index), view: views[index] })),
    filesystemTree: { id: 'database:root', children: filesystem.children },
    archiveViews,
    issues: mergeIssues(views.map((view) => view.issues), groupOf, everySide),
    summary: { files: tallyOf(totals.files), folders: tallyOf(totals.folders), archives: tallyOf(totals.archives) },
    isFiltering: views.some((view) => view.activeFilter?.isFiltering),
    hasFilterError: views.some((view) => view.activeFilter?.hasError),
  };
}

/** @param {TreeNode} node */
function nameKey(node) {
  return `${node.kind === 'folder' ? 'folder' : 'file'}:${node.name.toLowerCase()}`;
}

/**
 * The names one side has more than once at a level, in different letter case. Those are matched as
 * they are written.
 * @param {(TreeNode[] | undefined)[]} levels
 */
function findNamesHeldTwice(levels) {
  /** @type {Set<string>} */
  const heldTwice = new Set();
  for (const nodes of levels) {
    if (!nodes || nodes.length < 2) {
      continue;
    }

    /** @type {Set<string>} */
    const seen = new Set();
    for (const node of nodes) {
      const name = nameKey(node);
      if (seen.has(name)) {
        heldTwice.add(name);
      }
      seen.add(name);
    }
  }
  return heldTwice;
}

/**
 * The order of a tree's entries (see buildTreeFromRecords): folders first, then by name.
 * @param {ComparedNode} left
 * @param {ComparedNode} right
 */
function compareNodes(left, right) {
  if (left.kind !== right.kind) {
    return left.kind === 'folder' ? -1 : 1;
  }
  return left.name.localeCompare(right.name);
}

const CONTENT_LABELS = new Set([HASH_LABEL, 'Size', 'Download URL']);

/**
 * A merged file downloads from its URL while it is the same file everywhere. Once its content
 * changed, each version has its own URL, among its details.
 * @param {TreeNode[]} nodes
 * @param {readonly DifferingField[]} differences
 */
function sharedDownloadUrl(nodes, differences) {
  const [{ downloadUrl }] = nodes;
  const sameFile = !differences.some(({ label }) => CONTENT_LABELS.has(label));
  return sameFile || nodes.every((node) => node.downloadUrl === downloadUrl) ? downloadUrl : null;
}

/** Whether a database does not list a folder, but holds something inside it. @param {MergedEntry} entry */
function isImpliedFolder({ kind, id }) {
  return kind === 'folder' && /^(?:database|archive:.*?):missingfolder:/.test(id);
}

// Fields that only say more about another one, which holds the difference that counts.
const MINOR_LABELS = new Set([URL_SOURCE_LABEL, 'Summary counts']);
// The URLs of a file and of an archive: with a hash beside them, it tells whether the content changed.
const CONTENT_URL_LABELS = new Set(['Download URL', 'Archive URL']);
const COMMIT_IN_URL = /\/[0-9a-f]{40}(?=\/|$)/gi;

/**
 * The details of the sides that have an entry, as one list. Where they agree, a field is as the first
 * side has it; where they do not, it holds each value (see DifferingField). Before them come its
 * name, when the sides write it in different letter case, and whether they list the folder, when
 * only some do: of a folder it only implies, a database says nothing else.
 * @param {HeldEntry[]} held
 * @param {GroupOf} groupOf
 * @returns {(TextField | DifferingField)[]}
 */
function mergeDetails(held, groupOf) {
  const [{ entry: first }] = held;
  const listed = held.filter(({ entry }) => !isImpliedFolder(entry));
  /** @type {HeldField[][]} */
  const added = [];
  if (held.some(({ entry }) => entry.name !== first.name)) {
    added.push(held.map(({ bit, entry }) => ({ bit, field: { label: 'Name', value: /** @type {string} */ (entry.name), kind: 'code' } })));
  }
  if (listed.length && listed.length < held.length) {
    added.push(
      held.map(({ bit, entry }) => ({
        bit,
        field: { label: 'Role', value: isImpliedFolder(entry) ? 'Implicit parent folder' : 'Listed folder' },
      })),
    );
  }
  return [
    ...added.map((fields) => mergeField(fields[0].field.label, fields, { everywhere: true, hashed: false, derivedUrls: false, groupOf })),
    ...(listed.length ? mergeDetailLists(listed, groupOf) : first.details),
  ];
}

/**
 * @param {HeldEntry[]} held
 * @param {GroupOf} groupOf
 */
function mergeDetailLists(held, groupOf) {
  const hashed = held.every(({ entry }) => entry.details.some(({ label }) => label === HASH_LABEL));
  const derivedUrls = held.every(({ entry }) =>
    entry.details.some(({ label, value }) => label === URL_SOURCE_LABEL && value === DERIVED_URL_SOURCE),
  );

  /** @type {(TextField | DifferingField)[]} */
  const merged = [];
  /** @type {Set<string>} */
  const labels = new Set();
  for (const { entry } of held) {
    entry.details.forEach(({ label }, position) => {
      if (labels.has(label)) {
        return;
      }

      labels.add(label);
      /** @type {HeldField[]} */
      const fields = [];
      for (const { bit, entry: { details } } of held) {
        // Every entry of a kind lists its fields in the same order, but for those it does not have.
        const field = details[position]?.label === label ? details[position] : details.find((candidate) => candidate.label === label);
        if (field) {
          fields.push({ bit, field });
        }
      }
      merged.push(mergeField(label, fields, { everywhere: fields.length === held.length, hashed, derivedUrls, groupOf }));
    });
  }
  return merged;
}

/** @typedef {{ bit: number, field: TextField }} HeldField */
/** @typedef {{ everywhere: boolean, hashed: boolean, derivedUrls: boolean }} FieldContext */

/**
 * @param {string} label
 * @param {HeldField[]} fields
 * @param {FieldContext & { groupOf: GroupOf }} context
 * @returns {TextField | DifferingField}
 */
function mergeField(label, fields, { everywhere, hashed, derivedUrls, groupOf }) {
  const [{ field: first }] = fields;
  if (everywhere && fields.every(({ field }) => sameValue(field.value, first.value))) {
    return first;
  }

  /** @type {Map<string, { mask: number, field: TextField }>} */
  const groups = new Map();
  for (const { bit, field } of fields) {
    const value = Array.isArray(field.value) ? field.value.join('\n') : String(field.value);
    const group = groups.get(value);
    if (group) {
      group.mask |= bit;
    } else {
      groups.set(value, { mask: bit, field });
    }
  }

  return {
    label,
    minor: isMinorDifference(label, fields, { everywhere, hashed, derivedUrls }),
    versions: [...groups.values()].map(({ mask, field }) => ({ group: groupOf(mask), field })),
  };
}

/**
 * @param {TextField['value']} left
 * @param {TextField['value']} right
 */
function sameValue(left, right) {
  return (
    left === right ||
    (Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((item, index) => item === right[index]))
  );
}

/**
 * Whether values that are not written alike say the same of an entry. Databases are published by
 * tools that put a commit in every URL, in base_files_url or in each file's own, so each version of
 * a database changes all of them: a URL that only changes its commit, or that comes from
 * base_files_url (which the databases' cards compare), is not a difference of the file. Its hash
 * tells whether its content changed.
 * @param {string} label
 * @param {HeldField[]} fields
 * @param {FieldContext} context
 */
function isMinorDifference(label, fields, { everywhere, hashed, derivedUrls }) {
  if (MINOR_LABELS.has(label) || (label === 'Download URL' && derivedUrls)) {
    return true;
  }
  if (!everywhere) {
    return false;
  }

  const compared = fields.map(({ field }) => {
    if (Array.isArray(field.value)) {
      return [...field.value].sort().join('\n');
    }
    if (field.kind === 'url') {
      return CONTENT_URL_LABELS.has(label) && !hashed ? field.value : withoutCommits(field.value);
    }
    return label === HASH_LABEL ? field.value.toLowerCase() : field.value;
  });
  return compared.every((value) => value === compared[0]);
}

/** @param {string} url */
function withoutCommits(url) {
  return String(url).replace(COMMIT_IN_URL, '/');
}

/** Values that are long and change little: their versions show which part changed. @type {Set<string | undefined>} */
const LONG_KINDS = new Set(['url', 'code']);
const WORDS = /[\p{L}\p{N}]+|[^\p{L}\p{N}]/gu;

/** @typedef {{ start: string, changed: string, end: string }} ChangedParts */

/**
 * The versions of a differing field with the part of each one's text that is not in the others, in
 * whole words: the text before it and after it is the same in all of them. `parts` is null when there
 * is nothing to single out: a short value, one that is a list, or one that shares nothing with the
 * others.
 * @param {DifferingField['versions']} versions
 * @returns {(DifferingField['versions'][number] & { parts: ChangedParts | null })[]}
 */
export function markChangedParts(versions) {
  if (versions.length < 2 || !versions.every(({ field }) => LONG_KINDS.has(field.kind) && typeof field.value === 'string')) {
    return versions.map((version) => ({ ...version, parts: null }));
  }

  const texts = versions.map(({ field }) => /** @type {string} */ (field.value).match(WORDS) ?? []);
  const [first] = texts;
  const shortest = Math.min(...texts.map((words) => words.length));
  let start = 0;
  while (start < shortest && texts.every((words) => words[start] === first[start])) {
    start += 1;
  }
  let end = 0;
  while (end < shortest - start && texts.every((words) => words.at(-1 - end) === first.at(-1 - end))) {
    end += 1;
  }

  return versions.map((version, index) => ({
    ...version,
    parts:
      start || end
        ? {
            start: texts[index].slice(0, start).join(''),
            changed: texts[index].slice(start, texts[index].length - end).join(''),
            end: texts[index].slice(texts[index].length - end).join(''),
          }
        : null,
  }));
}

/** A tag as one of the databases gives it. @typedef {{ index: number, tag: EntryTag }} SidedTag */

/**
 * Tags are compared by name: databases number them on their own, and each version of a database can
 * number them again. The names a tag dictionary gives one number are one tag, in every database.
 * Merged, an entry's tags start with those some of its databases do not give it, which hold their
 * `group`; then come the ones they share.
 * @param {FilteredInspection[]} views
 * @param {ComparedSide[]} sides
 * @param {GroupOf} groupOf
 * @returns {(held: HeldEntry[], presentMask: number) => MergedTags}
 */
function createTagMerger(views, sides, groupOf) {
  const identityOf = createTagIdentities(views);
  // Many entries have the same tags, so each merged list is made once.
  /** @type {Map<string, MergedTags>} */
  const mergedLists = new Map();

  return (held, presentMask) => {
    const lists = held.map(({ entry }) => /** @type {EntryTag[]} */ (entry.primaryFields.find(({ kind }) => kind === 'tags')?.value ?? []));
    const key = [presentMask, ...lists.map((tags) => tags.map((tag) => `${tag.key} ${tag.label}`).join('\n'))].join('\n\n');
    let merged = mergedLists.get(key);
    if (!merged) {
      merged = mergeTagLists(held, lists, presentMask);
      mergedLists.set(key, merged);
    }
    return merged;
  };

  /**
   * @param {HeldEntry[]} held
   * @param {EntryTag[][]} lists
   * @param {number} presentMask
   * @returns {MergedTags}
   */
  function mergeTagLists(held, lists, presentMask) {
    /** @type {Map<string, { mask: number, tags: SidedTag[] }>} */
    const versionsOf = new Map();
    lists.forEach((tags, position) => {
      const { bit, index } = held[position];
      for (const tag of tags) {
        const id = identityOf(tag);
        const versions = versionsOf.get(id) ?? { mask: 0, tags: [] };
        if (!(versions.mask & bit)) {
          versions.mask |= bit;
          versions.tags.push({ index, tag });
        }
        versionsOf.set(id, versions);
      }
    });

    const merged = [...versionsOf].map(([id, { mask, tags }]) => ({
      mask,
      tag: { ...tags[0].tag, id: `tag:${id}`, rawLabel: joinTagNumbers(tags), ...(mask === presentMask ? {} : { group: groupOf(mask) }) },
    }));
    const differing = merged.filter(({ tag }) => tag.group).sort((left, right) => left.mask - right.mask);
    /**
     * @param {{ tag: EntryTag }[]} tags
     * @returns {TagsField[]}
     */
    const fieldOf = (tags) => (tags.length ? [{ label: 'Tags', value: tags.map(({ tag }) => tag), kind: 'tags' }] : []);
    return { tagFields: fieldOf([...differing, ...merged.filter(({ tag }) => !tag.group)]), tagDifferences: fieldOf(differing) };
  }

  /** The tag's number in each tag dictionary, once when they agree. @param {SidedTag[]} tags */
  function joinTagNumbers(tags) {
    const [{ tag: first }] = tags;
    return tags.every(({ tag }) => tag.rawLabel === first.rawLabel)
      ? first.rawLabel
      : tags
          .filter(({ tag }) => tag.rawLabel)
          .map(({ index, tag }) => `${tag.rawLabel} in ${sides[index].name}`)
          .join(', ');
  }
}

/**
 * What identifies a tag in every one of the databases: one of its names, the same for all of them.
 * @param {FilteredInspection[]} views
 * @returns {(tag: EntryTag) => string}
 */
function createTagIdentities(views) {
  /** @type {Map<string, string>} */
  const parents = new Map();
  /** @param {string} name */
  const identify = (name) => {
    let current = name;
    while (parents.has(current)) {
      current = /** @type {string} */ (parents.get(current));
    }
    return current;
  };
  for (const view of views) {
    /** @type {Map<number, string>} */
    const firstNames = new Map();
    for (const { name, index } of view.overview.tagDictionary) {
      const own = identify(normalizeTagName(name));
      const first = identify(firstNames.get(Number(index)) ?? own);
      if (own !== first) {
        parents.set(own, first);
      }
      firstNames.set(Number(index), first);
    }
  }
  return (tag) => identify(normalizeTagName((tag.names ?? [tag.label])[0]));
}

/**
 * The issues of the databases (or of an archive's versions), each once: one that not every one of
 * them has holds the `group` of those that do.
 * @param {(Issue[] | undefined)[]} lists
 * @param {GroupOf} groupOf
 * @param {number} presentMask
 * @returns {Issue[]}
 */
function mergeIssues(lists, groupOf, presentMask) {
  /** @type {Map<string, { mask: number, issue: Issue }>} */
  const merged = new Map();
  lists.forEach((issues, index) => {
    for (const issue of issues ?? []) {
      const key = `${issue.level}\n${issue.context}\n${issue.message}`;
      const found = merged.get(key);
      if (found) {
        found.mask |= 1 << index;
      } else {
        merged.set(key, { mask: 1 << index, issue: { ...issue, id: `${index}:${issue.id}` } });
      }
    }
  });
  return [...merged.values()].map(({ mask, issue }) => (mask === presentMask ? issue : { ...issue, group: groupOf(mask) }));
}

/**
 * Whether the databases that have an entry do not have it alike.
 * @param {Pick<EntryComparison, 'differences' | 'tagDifferences'>} entry
 */
function isModified({ differences, tagDifferences }) {
  return differences.length > 0 || tagDifferences.length > 0;
}

/** Whether an entry, or anything inside it, differs. @param {Pick<ComparedNode, 'comparison'>} entry */
function holdsDifferences({ comparison: { status, inside } }) {
  return status !== 'same' || (inside !== null && inside.same !== inside.total);
}

/**
 * @param {ComparedNode[]} nodes
 * @returns {ComparedNode[]}
 */
function keepDifferences(nodes) {
  return nodes.filter(holdsDifferences).map((node) =>
    // Nothing inside a folder some databases do not have is the same everywhere.
    node.children && node.comparison.status !== 'partial' ? { ...node, children: keepDifferences(node.children) } : node,
  );
}

/**
 * A comparison without what every database has alike. The folders and archives that hold a difference
 * stay, to show where it is.
 * @param {Comparison} comparison
 * @returns {Comparison}
 */
export function onlyDifferences(comparison) {
  return {
    ...comparison,
    filesystemTree: { ...comparison.filesystemTree, children: keepDifferences(comparison.filesystemTree.children) },
    archiveViews: comparison.archiveViews
      .filter(holdsDifferences)
      .map((archive) => ({ ...archive, tree: { ...archive.tree, children: keepDifferences(archive.tree.children) } })),
    issues: comparison.issues.filter((issue) => issue.group),
  };
}

/**
 * A comparison with only some of its entries: those `isShown` says, for what each is itself, and the folders
 * and archives that hold any of them, which count nothing else. What differs in one that is there only for
 * what it holds waits for its details.
 * @param {Comparison} comparison
 * @param {(entry: ComparedNode | ComparedArchive) => boolean} isShown
 * @returns {Comparison}
 */
function keepOnly(comparison, isShown) {
  /**
   * @param {ComparedNode[]} nodes
   * @returns {ComparedNode[]}
   */
  const keep = (nodes) =>
    nodes.flatMap((node) => {
      if (!node.children) {
        return isShown(node) ? [node] : [];
      }
      const children = keep(node.children);
      return children.length || isShown(node) ? [{ ...node, children, comparison: holderOf(node, children) }] : [];
    });

  /**
   * What a folder or an archive says of the comparison when only `left` is inside it.
   * @param {ComparedNode | ComparedArchive} entry
   * @param {ComparedNode[]} left
   * @returns {EntryComparison}
   */
  const holderOf = (entry, left) => {
    /** @type {Map<EntryComparison['status'] | SideGroup, number>} */
    const counts = new Map();
    /** @param {EntryComparison['status'] | SideGroup} kind @param {number} count */
    const add = (kind, count) => counts.set(kind, (counts.get(kind) ?? 0) + count);
    for (const node of left) {
      const { status, group: holders, inside } = node.comparison;
      if (isShown(node)) {
        add(status === 'partial' ? holders : status, 1);
      }
      if (inside) {
        add('same', inside.same);
        add('changed', inside.changed);
        inside.partial.forEach(({ group, count }) => add(group, count));
      }
    }
    const groups = entry.comparison.inside?.partial.map(({ group }) => group) ?? [];
    return {
      ...entry.comparison,
      ...(isShown(entry) ? null : UNCHANGED_DESCRIPTION),
      inside: {
        total: [...counts.values()].reduce((sum, count) => sum + count, 0),
        same: counts.get('same') ?? 0,
        changed: counts.get('changed') ?? 0,
        partial: groups.map((group) => ({ group, count: counts.get(group) ?? 0 })).filter(({ count }) => count),
      },
    };
  };

  return {
    ...comparison,
    filesystemTree: { ...comparison.filesystemTree, children: keep(comparison.filesystemTree.children) },
    archiveViews: comparison.archiveViews.flatMap((archive) => {
      const children = keep(archive.tree.children);
      return children.length || isShown(archive)
        ? [{ ...archive, tree: { ...archive.tree, children }, comparison: holderOf(archive, children) }]
        : [];
    }),
  };
}

/**
 * A comparison with only what is modified: what several databases have, but not alike. Of two, that is what
 * both have but different; of more, also what only some of them have, when it differs among those. Every
 * entry has a difference to show, so none of them waits in a compressed run.
 * @param {Comparison} comparison
 * @param {ComparedNode['kind']} [kind] Only the files, or only the folders, that are. An archive is neither.
 * @returns {Comparison}
 */
export function onlyModified(comparison, kind) {
  /** @param {{ kind?: ComparedNode['kind'], comparison: EntryComparison }} entry */
  const isShown = (entry) => isModified(entry.comparison) && (!kind || entry.kind === kind);
  return { ...keepOnly(onlyDifferences(comparison), isShown), withoutRuns: true };
}

/**
 * A comparison with only what every database has alike. A folder or an archive that is the same, but holds
 * nothing that is, is not there: it would look empty.
 * @param {Comparison} comparison
 * @returns {Comparison}
 */
export function onlySame(comparison) {
  return {
    ...keepOnly(comparison, ({ comparison: { status, inside } }) => status === 'same' && !inside?.total),
    issues: comparison.issues.filter((issue) => !issue.group),
  };
}

/**
 * Why the lists of the page are empty, when a comparison has something for them but shows none of it. What
 * archives hold is in a list of their own.
 * @param {Pick<Comparison, 'sides' | 'summary'>} comparison
 * @param {CompareMode} show
 * @param {{ tree: { children: unknown[] } }[]} archives Those the page shows, with what it shows of them.
 */
export function describeNothingShown({ sides, summary }, show, archives) {
  if (show === 'same') {
    const nothing = `Nothing here is the same in ${sides.length === 2 ? 'both' : 'all the'} databases.`;
    return { files: nothing, issues: nothing };
  }
  const kinds = show === 'modified-files' ? 'files' : show === 'modified-folders' ? 'folders' : 'files and folders';
  let files = 'The compared databases have the same files and folders.';
  if (archives.some(({ tree }) => tree.children.length)) {
    files = `The ${show === 'differences' ? `${kinds} that differ` : `modified ${kinds}`} are all inside archives.`;
  } else if ([summary.files, summary.folders].some(({ same, total }) => same !== total)) {
    files = `The ${kinds} that the compared databases share are the same.`;
  }
  return { files, issues: 'The compared databases have the same issues and warnings.' };
}

// How a tally reads, for tooltips and screen readers: "3 only in jtcores, 4 different".
/** @param {DifferenceTally} tally */
export function describeTally({ partial, changed }) {
  return [
    ...partial.map(({ group, count }) => `${count.toLocaleString()} only in ${group.label}`),
    ...(changed ? [`${changed.toLocaleString()} different`] : []),
  ].join(', ');
}

/** @param {number} count */
function countTags(count) {
  return `${count.toLocaleString()} ${count === 1 ? 'tag' : 'tags'}`;
}

/** A field of a compared database's card. @typedef {TextField & { differs: boolean }} CardField */

/**
 * What each compared database's card shows, with which of its values differ from another's
 * (`differs`). With `detailed` it lists its options too; otherwise only those that differ, and the
 * Linux system the databases install, which nothing else on the page tells.
 * @param {Inspection[]} inspections
 * @param {{ detailed: boolean }} options
 * @returns {CardField[][]}
 */
export function compareOverviews(inspections, { detailed }) {
  const sizes = inspections.map((inspection) => summarizeInspectionStorage(inspection, 0).rawBytes);
  const tagNames = inspections.map(({ overview }) => new Set(overview.tagDictionary.map(({ name }) => normalizeTagName(name))));
  /** @param {(inspection: Inspection, index: number) => unknown} valueOf */
  const differs = (valueOf) => inspections.some((inspection, index) => valueOf(inspection, index) !== valueOf(inspections[0], 0));
  /** @param {Inspection} inspection */
  const listed = ({ overview }) => (overview.importedDatabases.length ? overview.importedDatabases.map(String) : ['None']);
  /** @param {Inspection} inspection */
  const linuxOf = ({ overview }) => nameLinux(overview.linux);
  const linuxShown = detailed || inspections.some(({ overview }) => overview.linux);
  /**
   * @param {TextField} field
   * @param {boolean} isDifferent
   * @returns {CardField[]}
   */
  const option = (field, isDifferent) => (detailed || isDifferent ? [{ ...field, differs: isDifferent }] : []);

  const versionDiffers = differs(({ overview }) => overview.version);
  const timestampDiffers = differs(({ overview }) => overview.timestamp);
  const countsDiffer = differs(({ overview }) => formatCounts(overview.counts));
  const sizeDiffers = differs((_, index) => sizes[index]);
  const baseUrlDiffers = differs(({ overview }) => withoutCommits(overview.baseFilesUrl || ''));
  const filterDiffers = differs(({ overview }) => normalizeFilterPromptValue(overview.defaultFilter || ''));
  const importsDiffer = differs((inspection) => listed(inspection).join('\n'));
  const linuxDiffers = differs((inspection) => linuxOf(inspection).toLowerCase());
  const tagsDiffer = differs((_, index) => [...tagNames[index]].sort().join('\n'));

  return inspections.map((inspection, index) => {
    const { overview, source } = inspection;
    const ownTags = [...tagNames[index]].filter((name) => tagNames.some((names) => !names.has(name))).length;
    return [
      { label: 'Version', value: `v${overview.version}`, differs: versionDiffers },
      { label: 'Timestamp', value: overview.timestampLabel, differs: timestampDiffers },
      { label: 'Loaded from', value: source.sourceLabel, kind: 'url', differs: false },
      ...readThroughFields(source).map((field) => ({ ...field, differs: false })),
      { label: 'Counts', value: formatCounts(overview.counts), differs: countsDiffer },
      { label: 'Size', value: formatBytes(sizes[index]), differs: sizeDiffers },
      ...(linuxShown ? [{ label: 'Linux', value: linuxOf(inspection), differs: linuxDiffers }] : []),
      ...option({ label: 'base_files_url', value: overview.baseFilesUrl || 'None', kind: 'url' }, baseUrlDiffers),
      ...option({ label: 'Default filter', value: overview.defaultFilter || 'None' }, filterDiffers),
      ...option({ label: 'Imported db_files', value: listed(inspection) }, importsDiffer),
      ...option(
        {
          label: 'Tag dictionary',
          value: `${countTags(tagNames[index].size)}${ownTags ? `, ${ownTags.toLocaleString()} not in ${inspections.length === 2 ? 'the other' : 'all of them'}` : ''}`,
        },
        tagsDiffer,
      ),
    ];
  });
}

// The fields of a card that follow from what the comparison counts.
const COUNTED_LABELS = new Set(['Counts', 'Size']);

/**
 * What a comparison says when it counts no difference: that nothing differs, or what does, from the
 * databases' cards (see compareOverviews) and issues. Empty while some file, folder or archive
 * differs, and when FILTER leaves none to compare.
 * @param {Pick<Comparison, 'summary' | 'issues' | 'isFiltering'>} comparison
 * @param {CardField[][]} cards
 */
export function describeEqualContent({ summary, issues, isFiltering }, cards) {
  const tallies = [summary.files, summary.folders, summary.archives];
  if (tallies.some(({ total, same }) => same !== total) || (isFiltering && tallies.every(({ total }) => !total))) {
    return '';
  }

  const differing = [
    ...cards[0].filter(({ label, differs }) => differs && !COUNTED_LABELS.has(label)).map(({ label }) => label),
    ...(issues.some(({ group }) => group) ? ['Issues'] : []),
  ];
  if (!differing.length) {
    return isFiltering ? 'Nothing differs in what FILTER leaves of these databases.' : 'Nothing differs between these databases.';
  }
  return `The files, folders and archives${isFiltering ? ' that FILTER leaves' : ''} are the same. What differs: ${joinNames(differing)}.`;
}

/**
 * The filters a comparison starts with, as combined databases hold them (see combinedFilters.js),
 * from what is loaded and the databases that join it ([{ inspection, filterDefaults }]).
 *
 * The shared filter is the comparison's FILTER, which every database gets: the one the user typed, or
 * the shared one of combined databases. A database's default filter is about what it installs, not
 * what it holds, so it is left out: what it hides from one database would look missing from it. Own
 * filters are not applied either, but are kept for Combine, with those that database lists give.
 * @param {{ databases: SessionDatabase[], filterInput: string, combinedFilters: CombinedFilters }} loaded
 * @param {SessionDatabase[]} [joining]
 */
export function startComparisonFilters({ databases, filterInput, combinedFilters }, joining = []) {
  const several = databases.length > 1;
  return [...(several ? [] : databases), ...joining].reduce(
    (filters, { inspection, filterDefaults }) => addIncomingDatabaseFilters(filters, inspection, filterDefaults),
    several ? combinedFilters : { shared: typedFilter(databases[0], filterInput), overrides: {} },
  );
}

/**
 * The FILTER of a database shown alone, when it is not the one it starts with.
 * @param {SessionDatabase | undefined} database
 * @param {string} filterInput
 * @returns {FilterValue}
 */
function typedFilter(database, filterInput) {
  const defaultFilter = database
    ? resolveEffectiveDefaultFilter({
        ...database.filterDefaults,
        databaseDefaultFilter: database.inspection.overview.defaultFilter || '',
      })
    : '';
  const typed = normalizeFilterPromptValue(filterInput);
  return typed && typed !== normalizeFilterPromptValue(defaultFilter) ? { isSet: true, value: filterInput } : UNSET_FILTER;
}

/**
 * The link of a comparison (see urlState.js): the URLs of the databases loaded from one, in order,
 * and their FILTER. Uploaded databases cannot be shared: with fewer than two others, the link opens
 * Compare to choose what to compare them with.
 * @param {SessionDatabase[]} databases
 * @param {Pick<CombinedFilters, 'shared'>} filters
 * @param {CompareMode} compare
 * @returns {LinkSession}
 */
export function buildComparisonLink(databases, filters, compare) {
  const urls = databases
    .map(({ inspection }) => inspection.source)
    .filter(({ sourceKind }) => sourceKind === 'url')
    .map(({ sourceLabel }) => sourceLabel);
  return { databases: urls, filter: filters.shared, overrides: {}, compare };
}
