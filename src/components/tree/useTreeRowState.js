import { startTransition, useCallback, useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  collectVisibleRowIds,
  findCollapsibleRowIds,
  setDetailVisibilityOverride,
  setSetMembership,
  toggleDetailOverride,
  toggleSetMembership,
} from '../../lib/treeIndex.js';
import { recallTree, rememberTree } from './treeMemory.js';

// Which rows are collapsed, show details or show all their tags, the rows that are visible as a
// result, and the handlers that change them. Folders and archives start open, but for those of compared
// databases that the index says start closed, with the runs compressed into their bars. A list that
// comes back to the page starts as it was left (see treeMemory.js).
export default function useTreeRowState(index, detailed) {
  const [collapsedIds, setCollapsedIds] = useState(
    /** @returns {Set<string>} */ () => recallTree(index).collapsedIds ?? index.closedAtFirst,
  );
  const [detailOverrides, setDetailOverrides] = useState(() => recallTree(index).detailOverrides ?? new Map());
  const [expandedTagIds, setExpandedTagIds] = useState(() => recallTree(index).expandedTagIds ?? new Set());
  useEffect(() => {
    rememberTree(index, { collapsedIds, detailOverrides, expandedTagIds });
  }, [index, collapsedIds, detailOverrides, expandedTagIds]);
  const visibleRowIds = useMemo(
    () => collectVisibleRowIds(index.rootIds, index.rowsById, collapsedIds, index.runs),
    [index, collapsedIds],
  );

  const handleExpandAll = useCallback(() => {
    startTransition(() => {
      setCollapsedIds(new Set());
    });
  }, []);

  // Closes every folder and archive, and compresses every run.
  const handleCollapseAll = useCallback(() => {
    startTransition(() => {
      setCollapsedIds(new Set([...findCollapsibleRowIds(index), ...(index.runs?.byId.keys() ?? [])]));
    });
  }, [index]);

  const handleToggleCollapsed = useCallback((rowId) => {
    flushSync(() => {
      setCollapsedIds((current) => toggleSetMembership(current, rowId));
    });
  }, []);

  const handleToggleTags = useCallback((rowId) => {
    flushSync(() => {
      setExpandedTagIds((current) => toggleSetMembership(current, rowId));
    });
  }, []);

  const handleToggleDetails = useCallback(
    (rowId) => {
      flushSync(() => {
        setDetailOverrides((current) => toggleDetailOverride(current, rowId, detailed));
      });
    },
    [detailed],
  );

  const handleSetRowState = useCallback(
    (rowId, { collapsed, detailsVisible }) => {
      flushSync(() => {
        if (typeof collapsed === 'boolean') {
          setCollapsedIds((current) => setSetMembership(current, rowId, collapsed));
        }

        if (typeof detailsVisible === 'boolean') {
          setDetailOverrides((current) =>
            setDetailVisibilityOverride(current, rowId, detailsVisible, detailed),
          );
        }
      });
    },
    [detailed],
  );

  return {
    collapsedIds,
    setCollapsedIds,
    detailOverrides,
    expandedTagIds,
    visibleRowIds,
    handleExpandAll,
    handleCollapseAll,
    handleToggleCollapsed,
    handleToggleDetails,
    handleToggleTags,
    handleSetRowState,
  };
}
