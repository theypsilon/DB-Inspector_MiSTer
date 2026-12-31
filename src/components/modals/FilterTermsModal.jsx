import { useEffect, useEffectEvent, useRef, useState } from 'react';
import ModalFrame from './ModalFrame.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import useDebouncedValue from '../../hooks/useDebouncedValue.js';
import { inheritsMisterFilter } from '../../lib/filterDefaults.js';
import { searchFilterTerms, termUse, toggleSharedFilter, toggleTerm } from '../../lib/filterTerms.js';
import { COMBINED_DATABASES_IN_FULL_MAX, FILTER_INPUT_DEBOUNCE_MS } from '../../lib/utils.js';

/** @import { FilterTerm } from '../../lib/filterTerms.js' */

/**
 * How many files the FILTERs leave of all those the loaded databases list, or that they are settling.
 * @typedef {{ kept: number, total: number, pending: boolean, invalid: boolean }} FilterMatches
 */

/**
 * The databases that have a term, as the terms list names them: each, or how many past a few.
 * @param {{ dbIds: string[] }} props
 */
function TermDatabases({ dbIds }) {
  if (dbIds.length > COMBINED_DATABASES_IN_FULL_MAX) {
    return <span title={dbIds.join(', ')}>{`${dbIds.length} databases`}</span>;
  }

  return dbIds.map((dbId, index) => (
    <span key={dbId}>
      {index ? ' ' : null}
      <span className="db-chip">{dbId}</span>
    </span>
  ));
}

/** @param {number} count */
function describeEntries(count) {
  if (!count) {
    return 'No entries';
  }
  return `${count.toLocaleString()} ${count === 1 ? 'entry' : 'entries'}`;
}

/**
 * How many files the FILTERs leave of all the loaded databases list, once they have settled.
 * @param {FilterMatches} matches
 */
function describeMatches({ kept, total, pending, invalid }) {
  /** @param {number} count */
  const files = (count) => `${count.toLocaleString()} ${count === 1 ? 'file' : 'files'}`;
  if (pending) {
    return 'Counting matches…';
  }
  if (invalid) {
    return `Not a valid filter, so it matches all ${files(total)}`;
  }
  return kept === total ? `Matches all ${files(total)}` : `Matches ${kept.toLocaleString()} of ${files(total)}`;
}

/**
 * A term's numbers in the tag dictionaries, for database authors.
 * @param {FilterTerm} term
 * @param {boolean} combined
 */
function describeNumbers(term, combined) {
  if (!term.numbers.length) {
    return undefined;
  }
  return term.numbers
    .map(({ dbId, number }) => (combined ? `Tag ${number} in ${dbId}` : `Tag ${number} in the tag dictionary`))
    .join('\n');
}

/**
 * The terms one FILTER box can use (see src/lib/filterTerms.js), to keep or exclude in it: Keep
 * writes the term, Exclude writes it with `!`, and choosing what is already there takes it out. A
 * database's own filter can include the shared filter too, with a checkbox above FILTER.
 * @param {{
 *   intro: string,
 *   terms: FilterTerm[],
 *   withoutTerms: string[],
 *   combined: boolean,
 *   filter: string,
 *   sharedFilter?: string,
 *   matches: FilterMatches,
 *   search?: string,
 *   onFilterChange: (filter: string) => void,
 *   onSearchChange?: (search: string) => void,
 *   onClose: () => void,
 * }} props `intro` says which FILTER box the terms go in; `matches`, how many files of all the
 * loaded databases the FILTERs leave (`kept`, of `total`), or that they are settling. `search` is
 * what the search box opens with, and `onSearchChange` hears what it holds once typing pauses.
 * `sharedFilter` is the shared filter when the box is a database's own filter, which can include it
 * (the [mister] term); while it has no terms, there is nothing to include.
 */
export default function FilterTermsModal({
  intro,
  terms,
  withoutTerms,
  combined,
  filter,
  sharedFilter = '',
  matches,
  search = '',
  onFilterChange,
  onSearchChange,
  onClose,
}) {
  const [query, setQuery] = useState(search);
  const shown = searchFilterTerms(terms, query);

  // Once typing pauses, as FILTER reaches the link: the search's ends do not change what it finds.
  // Only a change is told: the search it opens with came from whoever opened it, who may since
  // have moved on (a link naming other terms while the dialog was away for a database to load).
  const settledQuery = useDebouncedValue(query.trim(), FILTER_INPUT_DEBOUNCE_MS);
  const toldQueryRef = useRef(search.trim());
  /** @type {(search: string) => void} */
  const reportSearch = useEffectEvent((value) => onSearchChange?.(value));
  useEffect(() => {
    if (settledQuery !== toldQueryRef.current) {
      toldQueryRef.current = settledQuery;
      reportSearch(settledQuery);
    }
  }, [settledQuery]);

  /** @type {(event: KeyboardEvent) => void} */
  const handleKeyDown = useEffectEvent((event) => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      onClose();
    }
  });

  useEffect(() => {
    /** @param {KeyboardEvent} event */
    const listener = (event) => handleKeyDown(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  return (
    <ModalFrame
      label="FILTER"
      title="Filter terms"
      className="picker-panel filter-terms-panel"
      onClose={onClose}
      footer={
        <>
          {sharedFilter.trim() ? (
            <label className="filter-terms-shared">
              <span className="filter-terms-shared-words">
                <input
                  type="checkbox"
                  className="catalog-option-check"
                  checked={inheritsMisterFilter(filter)}
                  onChange={(event) => onFilterChange(toggleSharedFilter(filter, event.target.checked))}
                />
                <span>Include the shared filter ([mister])</span>
              </span>{' '}
              <code>{sharedFilter.trim()}</code>
            </label>
          ) : null}
          <p className="filter-terms-current">
            <span className="catalog-meta-label">FILTER</span>{' '}
            {filter.trim() ? <code>{filter.trim()}</code> : <span className="filter-terms-empty">No terms</span>}{' '}
            <span className="filter-terms-matches" aria-live="polite">
              {describeMatches(matches)}
            </span>
          </p>
          <button type="button" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <p className="helper-copy">
        {intro} Choosing a term again takes it out.
      </p>
      <input
        className="filter-terms-search"
        type="search"
        aria-label="Search terms"
        placeholder="Search terms"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        autoFocus
      />
      <ul className="filter-terms-list modal-list" aria-label="Terms">
        {shown.map((term) => {
          const use = termUse(filter, term);
          return (
            <li key={term.id} className="filter-term">
              <div className="filter-term-text">
                <p className="filter-term-names">
                  <strong title={describeNumbers(term, combined)}>{term.name}</strong>
                  {term.aliases.length ? <> <span className="filter-term-aliases">also {term.aliases.join(', ')}</span></> : null}
                </p>
                <p className="filter-term-meta">
                  <span>{describeEntries(term.entries)}</span>
                  {combined ? <> <TermDatabases dbIds={term.dbIds} /></> : null}
                </p>
              </div>
              <div className="filter-term-actions">
                <button
                  type="button"
                  className={use.kept ? 'filter-term-use active' : 'filter-term-use'}
                  aria-pressed={use.kept}
                  aria-label={`Keep ${term.name}`}
                  onClick={() => onFilterChange(toggleTerm(filter, term, 'kept'))}
                >
                  Keep
                </button>
                <button
                  type="button"
                  className={use.excluded ? 'filter-term-use active' : 'filter-term-use'}
                  aria-pressed={use.excluded}
                  aria-label={`Exclude ${term.name}`}
                  onClick={() => onFilterChange(toggleTerm(filter, term, 'excluded'))}
                >
                  Exclude
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {!shown.length ? <EmptyState message={terms.length ? 'No term has that name.' : 'There are no terms to filter by.'} /> : null}
      {combined && withoutTerms.length ? (
        <p className="helper-copy filter-terms-without">
          No terms in{' '}
          {withoutTerms.map((dbId, index) => (
            <span key={dbId}>
              {index ? ', ' : null}
              <span className="db-chip">{dbId}</span>
            </span>
          ))}
          .
        </p>
      ) : null}
    </ModalFrame>
  );
}
