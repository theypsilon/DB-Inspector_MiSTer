import { startTransition, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  buildExplorerAnchor,
  buildTermsAnchor,
  parseExplorerAnchor,
  parseNodeAnchor,
  parseTermsAnchor,
  readLink,
  writeLinkAnchor,
  writeLinkDetailed,
} from './lib/urlState.js';
import { buildExplorerTree } from './lib/explorer.js';
import { INSTALL_ALL_ANCHOR, sessionInstallFilters, splitInstallableDatabases } from './lib/downloaderIni.js';
import { MAX_COMPARED_DATABASES } from './lib/compare.js';
import { holdPage } from './lib/pageScroll.js';
import { jumpToSection } from './lib/sectionJump.js';
import { haveDistinctDbIds } from './lib/combinedFilters.js';
import {
  DEFAULT_CLUSTER_SIZE_BYTES,
  buildCombinedFilterSummaryCopy,
  buildComparisonSummaryCopy,
  buildFilterSummaryCopy,
  collectTextMatchRanges,
  runAfterNextPaint,
} from './lib/utils.js';
import { createAppModel } from './model/appModel.js';
import {
  selectCatalogOptions,
  selectCatalogStatus,
  selectCatalogVersions,
  selectChoice,
  selectEffectiveDefaultFilter,
} from './model/selectors.js';
import { canResetFilter, countLoadedFiles } from './model/views.js';
import useFileDropzone from './hooks/useFileDropzone.js';
import useGlobalSearch from './hooks/useGlobalSearch.js';
import useToolPlaces from './hooks/useToolPlaces.js';
import { useComparisonView, useInspectorView } from './hooks/useToolViews.js';
import AddComparedModal from './components/modals/AddComparedModal.jsx';
import CatalogPickerModal from './components/modals/CatalogPickerModal.jsx';
import SourcePickerModal from './components/modals/SourcePickerModal.jsx';
import ReplaceLoadedModal from './components/modals/ReplaceLoadedModal.jsx';
import FilterOverrideModal from './components/modals/FilterOverrideModal.jsx';
import InstallModal from './components/modals/InstallModal.jsx';
import InstallAllModal from './components/modals/InstallAllModal.jsx';
import DownloadErrorModal from './components/modals/DownloadErrorModal.jsx';
import FilesystemSection from './components/tree/FilesystemSection.jsx';
import ArchiveSummariesSection from './components/tree/ArchiveSummariesSection.jsx';
import FindBar from './components/FindBar.jsx';
import SourceLoaders from './components/SourceLoaders.jsx';
import Hero, { CompareHero } from './components/Hero.jsx';
import ThemeMenu from './components/ui/ThemeMenu.jsx';
import ToolSwitch from './components/ui/ToolSwitch.jsx';
import ChoicePanel from './components/ChoicePanel.jsx';
import ComparePanel from './components/ComparePanel.jsx';
import { focusCompareSearch } from './components/CompareChooser.jsx';
import ErrorPanel from './components/ErrorPanel.jsx';
import LoadingPanel from './components/LoadingPanel.jsx';
import DatabaseOverview from './components/DatabaseOverview.jsx';
import FilterPanel from './components/FilterPanel.jsx';
import IssuesSection from './components/IssuesSection.jsx';
import CombinedOverview from './components/CombinedOverview.jsx';
import CombinedFilterPanel from './components/CombinedFilterPanel.jsx';
import ComparisonOverview from './components/ComparisonOverview.jsx';
import CollisionsSection from './components/tree/CollisionsSection.jsx';
import LoadModeModal from './components/modals/LoadModeModal.jsx';
import ClearDatabasesModal from './components/modals/ClearDatabasesModal.jsx';
import ImageViewerModal from './components/modals/ImageViewerModal.jsx';
import ExplorerModal from './components/explorer/ExplorerModal.jsx';
import FilterTermsModal from './components/modals/FilterTermsModal.jsx';
import { buildFilterTerms } from './lib/filterTerms.js';

/** @import { SubmitEvent } from 'react' */
/** @import { CombinedView } from './lib/combine.js' */
/** @import { SessionDatabase } from './lib/combinedFilters.js' */
/** @import { Comparison } from './lib/compare.js' */
/** @import { FilteredInspection } from './lib/database.js' */
/** @import { DownloadError } from './lib/downloads.js' */
/** @import { RowIndex } from './lib/treeIndex.js' */
/** @import { NodeAnchor } from './lib/urlState.js' */
/** @import { Tool } from './model/appModel.js' */

const FIND_SHORTCUT_LABEL =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘F' : 'Ctrl+F';

// The page's title with each tool, for its tab and the browser's history.
/** @type {Record<Tool, string>} */
const PAGE_TITLES = {
  inspect: 'MiSTer Custom Database Inspector',
  compare: 'MiSTer Custom Database Comparison',
};

/** The explorer, while it is open. @typedef {{ path: string, key: number }} OpenExplorer */
/** The filter terms, while they are open. @typedef {{ tool: Tool, target: string, search: string, key: number }} OpenTerms */

// The page, which shows one of its two tools: the inspector, or Compare. Its state and what changes it
// live in the app model (src/model/appModel.js); this renders that state, forwards user actions to
// it, and keeps what only the page needs: the detailed toggle, tooltips, find-in-page, anchors,
// scrolling, and the install (of one database, or of all of them from the console), download,
// explorer and filter terms dialogs. A dialog belongs to the tool it was opened in.
export default function App() {
  const fileInputRef = useRef(/** @type {HTMLInputElement | null} */ (null));
  const [model] = useState(createAppModel);
  // The model's changes render as state updates of the page, batched with its own, and each render
  // the page commits is reported back to the model (see createAppModel).
  const [state, setModelState] = useState(model.getState);
  useLayoutEffect(() => {
    const unsubscribe = model.subscribe(() => setModelState(model.getState()));
    setModelState(model.getState());
    return unsubscribe;
  }, [model]);
  useLayoutEffect(() => {
    model.commit(state);
  });
  const {
    tool,
    arrivals,
    databaseUrl,
    loadingMessage,
    addingMessage,
    errorMessage,
    databases,
    filterInput,
    debouncedFilterInput,
    combinedFilters,
    debouncedCombinedFilters,
    compare,
    choicePickerOpen,
    catalogModalOpen,
    runtimeCatalog,
    prompt,
    uploads,
  } = state;
  const comparing = tool === 'compare';
  const choice = selectChoice(state);
  const effectiveDefaultFilter = selectEffectiveDefaultFilter(state);
  const catalogOptions = selectCatalogOptions(state);
  const catalogReady = catalogOptions.length > 0;
  const catalogDisplayStatus = selectCatalogStatus(state);
  const [clusterSizeBytes, setClusterSizeBytes] = useState(DEFAULT_CLUSTER_SIZE_BYTES);
  // Whether each tool shows details, as its link says.
  const [detailedTools, setDetailedTools] = useState(
    /** @returns {Record<Tool, boolean>} */ () => ({ inspect: false, compare: false, [tool]: readLink().detailed }),
  );
  const databaseDetailed = detailedTools[tool];
  const [installModalOpen, setInstallModalOpen] = useState(false);
  const [installAllOpen, setInstallAllOpen] = useState(false);
  const [downloadError, setDownloadError] = useState(/** @type {{ tool: Tool, error: DownloadError } | null} */ (null));
  const [installDbId, setInstallDbId] = useState(/** @type {string | null} */ (null));
  const [nodeAnchor, setNodeAnchor] = useState(/** @type {(NodeAnchor & { tool: Tool }) | null} */ (null));
  // The explorer, while it is open: the path it opens at, and a key that is new each time it opens.
  const [explorer, setExplorer] = useState(/** @type {OpenExplorer | null} */ (null));
  // Where the explorer was last, to open there again, until another database is shown.
  const explorerPathRef = useRef(/** @type {string | null} */ (null));
  const explorerOpenerRef = useRef(/** @type {Element | null} */ (null));
  // The image a tree row's VIEW shows ({ name, url }), and what had the focus before it; null while closed.
  const [imageViewer, setImageViewer] = useState(/** @type {{ name: string, url: string, tool: Tool } | null} */ (null));
  const imageViewerOpenerRef = useRef(/** @type {Element | null} */ (null));
  const explorerKeyRef = useRef(0);
  // The FILTER box whose terms are shown (`target`): 'main' (FILTER, or the shared filter of
  // combined or compared databases), or the db_id of a combined database's own filter; with the search they
  // open with, and a key that opens them afresh when a link names them again. null while closed.
  const [termsDialog, setTermsDialog] = useState(/** @type {OpenTerms | null} */ (null));
  const termsKeyRef = useRef(0);
  const termsTarget = termsDialog?.tool === tool ? termsDialog.target : null;
  // The terms open in the page's link too: `terms`, or terms:<db_id> for a database's own filter,
  // then ?<search> while their search holds something.
  /** @type {(target: string, search?: string) => void} */
  const openTerms = useCallback((target, search = '') => {
    termsKeyRef.current += 1;
    setTermsDialog({ tool, target, search, key: termsKeyRef.current });
    writeLinkAnchor(buildTermsAnchor(target === 'main' ? null : target, search));
  }, [tool]);
  const dropzone = useFileDropzone(model.addDrop);
  /** @type {(next: boolean) => void} */
  const handleDatabaseDetailedChange = useCallback((next) => {
    startTransition(() => {
      setDetailedTools((current) => ({ ...current, [tool]: next }));
    });
    writeLinkDetailed(next);
  }, [tool]);
  /** @type {(error: DownloadError) => void} */
  const handleDownloadError = useCallback((error) => {
    setDownloadError({ tool, error });
  }, [tool]);
  // What each tool shows, and what the page's sections show: that of the tool it is on.
  const inspected = useInspectorView(state, clusterSizeBytes);
  const compared = useComparisonView(state);
  const { inspection, isCombined, displayedInspection, combinedView, storageSummary } = inspected;
  const { comparison } = compared;
  const shown = comparing ? compared : inspected;
  const { activeView, isFiltering, filesystemIndex, archivesIndex, collisionsIndex, hasEssentialHint, hasUntaggedItems } = shown;
  const shownDatabases = comparing ? compare.databases : databases;
  // The explorer shows the card that databases would leave, which compared ones do not share.
  const explorerOpen = explorer !== null && Boolean(activeView) && !comparing;
  const explorerTree = useMemo(
    () => (explorerOpen ? buildExplorerTree(/** @type {CombinedView | FilteredInspection} */ (activeView)) : null),
    [explorerOpen, activeView],
  );
  const termsOpen = termsTarget !== null && Boolean(activeView);
  // The terms of the databases the FILTER box applies to, before their filters.
  const filterTerms = useMemo(() => {
    if (!termsOpen) {
      return null;
    }
    if (comparing) {
      return buildFilterTerms(
        /** @type {Comparison} */ (comparison).sides.map(({ index, name }) => ({ dbId: name, inspection: shownDatabases[index].inspection })),
      );
    }
    const loaded = shownDatabases.map(({ inspection: database }) => ({ dbId: database.overview.dbId, inspection: database }));
    return buildFilterTerms(isCombined && termsTarget !== 'main' ? loaded.filter(({ dbId }) => dbId === termsTarget) : loaded);
  }, [termsOpen, termsTarget, comparing, comparison, isCombined, shownDatabases]);
  // How many files the shown databases list, for the terms' dialog to count matches against:
  // counted once the dialog is on screen (see the effect below), for the databases it was counted for,
  // whose files count differently when they are combined and when they are compared.
  const [loadedFiles, setLoadedFiles] = useState(
    /** @type {{ databases: SessionDatabase[] | null, comparing: boolean, count: number }} */ ({ databases: null, comparing: false, count: 0 }),
  );
  const loadedFilesCounted = loadedFiles.databases === shownDatabases && loadedFiles.comparing === comparing;
  const loadedFileCount = loadedFilesCounted ? loadedFiles.count : null;
  const downloadErrorOpen = downloadError?.tool === tool;
  // The explorer, the terms, a tree row's image and the chooser over a comparison cover the page.
  const imageViewerOpen = imageViewer?.tool === tool && Boolean(activeView);
  const pageCovered = explorerOpen || termsOpen || imageViewerOpen || compare.adding;
  const filterPending = filterInput !== debouncedFilterInput;
  const globalSearch = useGlobalSearch({
    filesystemIndex,
    archivesIndex,
    collisionsIndex,
    hasEssentialHint,
    // Find-in-page stands aside while a dialog covers the page.
    hasInspection: !!activeView && !pageCovered,
  });

  // Effect Events run only when the dependencies listed on their effects change, and read
  // everything else as of that render.
  const highlightFilterMatch = useEffectEvent(() => {
    const match = globalSearch.currentMatch;
    if (match?.section !== 'filter') return;
    const el = document.getElementById(match.rowId);
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.top < 0 || rect.bottom > window.innerHeight) {
      el.scrollIntoView({ block: 'center' });
    }
    if (!CSS.highlights) return;
    CSS.highlights.delete('search-match');
    const query = globalSearch.activeQuery.toLowerCase();
    if (!query) return;
    const ranges = collectTextMatchRanges(el, query, { firstMatchPerNode: true });
    if (ranges.length) CSS.highlights.set('search-match', new Highlight(...ranges));
  });

  useEffect(() => {
    highlightFilterMatch();
  }, [globalSearch.currentMatch?.token]);

  useEffect(() => {
    if (!CSS.highlights) return;
    const query = globalSearch.activeQuery.toLowerCase();
    const el = document.getElementById('filter-essential-hint');
    if (!query || !el || globalSearch.currentMatch?.rowId === 'filter-essential-hint') {
      CSS.highlights.delete('search-match-all-filter');
      return;
    }
    const ranges = collectTextMatchRanges(el, query, { firstMatchPerNode: true });
    if (ranges.length) CSS.highlights.set('search-match-all-filter', new Highlight(...ranges));
    else CSS.highlights.delete('search-match-all-filter');
  }, [globalSearch.activeQuery, globalSearch.currentMatch]);

  useEffect(() => {
    /** @param {MouseEvent} event */
    const onMouseDown = (event) => {
      const tooltip = /** @type {Element} */ (event.target).closest('.tree-title-tooltip, .chip-tooltip, .info-tip');
      if (tooltip) tooltip.setAttribute('data-selecting', '');
    };
    const onMouseUp = () => {
      for (const el of document.querySelectorAll('[data-selecting]')) {
        el.removeAttribute('data-selecting');
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, []);

  // Goes where the link's anchor points: a row, a section, the install dialog, the explorer, or
  // the filter terms. A tool gets other databases only while the page shows it, and its link.
  const openLinkAnchor = useEffectEvent(() => {
    if (!shownDatabases.length) {
      return;
    }

    const { at } = readLink();
    if (!comparing) {
      if (inspection?.source.sourceKind === 'url' && inspection.source.requestedUrl && at === 'install') {
        setInstallModalOpen(true);
        return;
      }
      if (at === INSTALL_ALL_ANCHOR) {
        setInstallAllOpen(true);
        return;
      }

      // Other databases: the explorer starts again from the SD card, open only when the link says.
      explorerPathRef.current = null;
      const explorerPath = parseExplorerAnchor(at);
      if (explorerPath !== null) {
        explorerKeyRef.current += 1;
        setExplorer({ path: explorerPath, key: explorerKeyRef.current });
        return;
      }
      setExplorer(null);
    }
    // A database's own filter's terms, while it has one; else FILTER's (and the link says so).
    const terms = parseTermsAnchor(at);
    if (terms) {
      const ownFilter =
        !comparing && isCombined && terms.dbId !== null && Object.hasOwn(combinedFilters.overrides, terms.dbId);
      openTerms(ownFilter ? terms.dbId : 'main', terms.search);
      return;
    }
    setTermsDialog(null);

    const anchor = parseNodeAnchor(
      at,
      !comparing && isCombined ? databases.map(({ inspection: database }) => database.overview.dbId) : null,
    );
    if (anchor) {
      setNodeAnchor({ ...anchor, tool });
    } else if (at) {
      runAfterNextPaint(() => {
        const target = /** @type {(HTMLElement & { open?: boolean }) | null} */ (document.getElementById(`section-${at}`));
        if (!target) return;

        if (target.tagName === 'DETAILS' && !target.open) {
          target.open = true;
        }

        jumpToSection(target);
      });
    }
  });

  useEffect(() => {
    openLinkAnchor();
  }, [inspected.keyBase, compared.keyBase]);

  // The model's reactions run with the page's effects, after the anchor above, as the effects they
  // replaced did.
  useEffect(() => {
    model.runReactions(state);
  });

  useEffect(() => model.connect(), [model]);

  useEffect(() => {
    document.title = PAGE_TITLES[tool];
  }, [tool]);

  // Find-in-page belongs to what the page shows: going to the other tool closes it.
  const closeSearch = useEffectEvent(() => globalSearch.closeSearch());
  useEffect(() => {
    closeSearch();
  }, [tool]);

  const modalOpen = catalogModalOpen || choicePickerOpen || Boolean(prompt) || pageCovered;
  useEffect(() => {
    if (!modalOpen) {
      return undefined;
    }

    const releasePage = holdPage();

    /** @param {KeyboardEvent} event */
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        model.escape();
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      releasePage();
    };
  }, [model, modalOpen, catalogModalOpen, choicePickerOpen, prompt]);

  // Each tool shows where the page was in it, once a dialog of the other no longer holds the page, or one
  // of its own does (see above).
  useToolPlaces(model, state);

  // What an action shows anew has the details its link says. When what was pressed is gone, the
  // chooser's search takes its focus.
  const arrive = useEffectEvent(() => {
    setDetailedTools((current) => ({ ...current, [tool]: readLink().detailed }));
    if (!document.activeElement || document.activeElement === document.body) {
      focusCompareSearch();
    }
  });
  useEffect(() => {
    if (arrivals) {
      arrive();
    }
  }, [arrivals]);

  // The terms' dialog shows first, counting, and its count of the loaded files follows a frame
  // later: counting every file of many databases would hold the dialog back.
  useEffect(() => {
    if (!termsOpen || loadedFilesCounted) {
      return undefined;
    }

    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() =>
        setLoadedFiles({ databases: shownDatabases, comparing, count: countLoadedFiles(shownDatabases, { comparing }) }),
      );
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [termsOpen, shownDatabases, comparing, loadedFilesCounted]);

  /** @param {SubmitEvent} event */
  function loadUrl(event) {
    event.preventDefault();
    /** @type {HTMLElement | null} */ (document.activeElement)?.blur?.();
    model.loadUrl();
  }

  const installDatabase = installDbId
    ? combinedView?.databases.find(({ dbId }) => dbId === installDbId) ?? null
    : null;

  function openInstallModal() {
    setInstallModalOpen(true);
    writeLinkAnchor('install');
  }

  // install_all() in the browser's console opens the install dialog of every loaded database, which
  // no button opens. The explorer and the terms make way for it, and the link names it.
  const openInstallAll = useEffectEvent(() => {
    if (comparing) {
      console.warn('install_all(): Compare installs nothing. Go to Inspect first.');
      return;
    }
    if (!databases.length) {
      console.warn('install_all(): no databases are loaded. Open some first.');
      return;
    }

    setExplorer(null);
    setTermsDialog(null);
    setInstallAllOpen(true);
    writeLinkAnchor(INSTALL_ALL_ANCHOR);
  });

  useEffect(() => {
    const page = /** @type {Window & { install_all?: () => void }} */ (window);
    page.install_all = () => openInstallAll();
    return () => {
      delete page.install_all;
    };
  }, []);

  const closeTerms = useCallback(() => {
    setTermsDialog(null);
    if (parseTermsAnchor(readLink().at)) {
      writeLinkAnchor('');
    }
  }, []);

  // The explorer opens where it was last, and closing it gives the focus back to what opened it.
  const openExplorer = useCallback(() => {
    explorerOpenerRef.current = document.activeElement;
    explorerKeyRef.current += 1;
    setExplorer({ path: explorerPathRef.current ?? '', key: explorerKeyRef.current });
  }, []);

  /** @type {(path: string) => void} */
  const handleExplorerLocation = useCallback((path) => {
    explorerPathRef.current = path;
    writeLinkAnchor(buildExplorerAnchor(path));
  }, []);

  const closeExplorer = useCallback(() => {
    setExplorer(null);
    if (parseExplorerAnchor(readLink().at) !== null) {
      writeLinkAnchor('');
    }
    const opener = explorerOpenerRef.current;
    explorerOpenerRef.current = null;
    if (opener instanceof HTMLElement && opener.isConnected) {
      opener.focus({ preventScroll: true });
    }
  }, []);

  /** @type {(image: { name: string, url: string }) => void} */
  const viewImage = useCallback((image) => {
    imageViewerOpenerRef.current = document.activeElement;
    setImageViewer({ ...image, tool });
  }, [tool]);

  const closeImageViewer = useCallback(() => {
    setImageViewer(null);
    const opener = imageViewerOpenerRef.current;
    imageViewerOpenerRef.current = null;
    if (opener instanceof HTMLElement && opener.isConnected) {
      opener.focus({ preventScroll: true });
    }
  }, []);

  function searchForEssential() {
    globalSearch.setQuery('essential');
    globalSearch.openSearch();
  }

  function openGlobalSearch() {
    if (!globalSearch.open) globalSearch.openSearch();
  }

  // Only differences are shown, and the files and folders hold none.
  const sameFiles =
    comparing &&
    compare.show === 'differences' &&
    comparison !== null &&
    comparison.summary.files.total + comparison.summary.folders.total > 0 &&
    /** @type {Comparison} */ (activeView).filesystemTree.children.length === 0;

  // Once a database is loaded or being loaded (from a link, or chosen from a list or uploads), the
  // hero is just its title, so the database starts higher on the page.
  const heroCompact = databases.length > 0 || Boolean(loadingMessage) || Boolean(choice) || readLink().databases.length > 0;
  const comparisonCatalog = { options: selectCatalogVersions(state), status: catalogDisplayStatus, error: runtimeCatalog.error };
  /** @param {NodeAnchor['section']} section */
  const anchorOf = (section) => (nodeAnchor?.tool === tool && nodeAnchor.section === section ? nodeAnchor : null);

  return (
    <main className="app-shell">
      <ToolSwitch tool={tool} onShow={(name) => (name === 'compare' ? model.showCompare() : model.showInspector())} />
      <ThemeMenu />
      {comparing ? <CompareHero /> : <Hero compact={heroCompact} />}

      {comparing ? null : (
        <SourceLoaders
          dropzone={dropzone}
          fileInputRef={fileInputRef}
          onFilesChosen={model.addChosenFiles}
          uploads={uploads}
          onRemoveUpload={model.removeUpload}
          onClearUploads={model.clearUploads}
          onOpenUploads={model.openUploads}
          databaseUrl={databaseUrl}
          onDatabaseUrlChange={model.setDatabaseUrl}
          onFetchSubmit={loadUrl}
          catalogReady={catalogReady}
          catalogCount={catalogOptions.length}
          catalogStatus={catalogDisplayStatus}
          catalogError={runtimeCatalog.error}
          onBrowseCatalog={model.openCatalog}
        />
      )}

      <div className={comparing && /** @type {number} */ (comparison?.sides.length) > 2 ? 'results-stack comparing-many' : 'results-stack'}>
        {!comparing && errorMessage ? <ErrorPanel message={errorMessage} /> : null}

        {!comparing && addingMessage ? (
          <section className="panel status-panel">
            <p className="status loading">{addingMessage}</p>
          </section>
        ) : null}

        {/* Uploads wait in the Upload card instead (see SourceLoaders). */}
        {!comparing && choice && choice.kind !== 'upload' ? (
          <ChoicePanel choice={choice} onBrowseEntries={model.openChoicePicker} />
        ) : null}

        {comparing && comparison ? (
          <>
            {compare.error && !compare.adding ? <ErrorPanel message={compare.error} /> : null}

            <ComparisonOverview
              databases={compare.databases}
              comparison={comparison}
              detailed={databaseDetailed}
              onDetailedChange={handleDatabaseDetailedChange}
              onlyDifferences={compare.show === 'differences'}
              onOnlyDifferencesChange={model.compare.showOnlyDifferences}
              onAdd={compare.databases.length < MAX_COMPARED_DATABASES ? model.compare.openAdding : undefined}
              onSwap={compare.databases.length === 2 ? model.compare.swap : undefined}
              onCombine={haveDistinctDbIds(compare.databases) ? model.combineCompared : undefined}
              onRemove={model.compare.remove}
              onClear={model.clearDatabases}
            />

            <FilterPanel
              filterInput={compare.filters.shared.value}
              onFilterInputChange={model.compare.setFilter}
              canReset={compare.filters.shared.isSet}
              onReset={model.compare.resetFilter}
              onBrowseTerms={() => openTerms('main')}
              hasEssentialHint={hasEssentialHint}
              hasUntaggedItems={hasUntaggedItems}
              onSearchEssential={searchForEssential}
              note="Applies to every compared database, in place of its default filter."
              filterPending={compare.filters !== compare.debouncedFilters}
              summary={buildComparisonSummaryCopy(comparison)}
              storageSummary={null}
              clusterSizeBytes={clusterSizeBytes}
              onClusterSizeChange={setClusterSizeBytes}
            />
          </>
        ) : null}

        {!comparing && combinedView ? (
          <>
            <CombinedOverview
              databases={databases}
              detailed={databaseDetailed}
              onDetailedChange={handleDatabaseDetailedChange}
              onInstall={setInstallDbId}
              onClear={model.clearDatabases}
            />

            <CombinedFilterPanel
              databases={combinedView.databases}
              sharedFilter={combinedFilters.shared}
              overrides={combinedFilters.overrides}
              onSharedFilterChange={model.setSharedFilter}
              onSharedFilterReset={model.resetSharedFilter}
              onOverrideChange={model.setOwnFilter}
              onOverrideAdd={model.addOwnFilter}
              onOverrideRemove={model.removeOwnFilter}
              onBrowseTerms={(target) => openTerms(target === 'shared' ? 'main' : target)}
              hasEssentialHint={hasEssentialHint}
              hasUntaggedItems={hasUntaggedItems}
              onSearchEssential={searchForEssential}
              filterPending={combinedFilters !== debouncedCombinedFilters}
              summary={buildCombinedFilterSummaryCopy(combinedView)}
              storageSummary={storageSummary}
              clusterSizeBytes={clusterSizeBytes}
              onClusterSizeChange={setClusterSizeBytes}
            />
          </>
        ) : null}

        {!comparing && displayedInspection ? (
          <>
            <DatabaseOverview
              inspection={displayedInspection}
              detailed={databaseDetailed}
              onDetailedChange={handleDatabaseDetailedChange}
              onInstall={openInstallModal}
              onCompare={model.compareWithLoaded}
              onClear={model.clearDatabases}
            />

            <FilterPanel
              filterInput={filterInput}
              onFilterInputChange={model.setFilterInput}
              canReset={canResetFilter(filterInput, effectiveDefaultFilter)}
              onReset={model.resetFilter}
              onBrowseTerms={() => openTerms('main')}
              hasEssentialHint={hasEssentialHint}
              hasUntaggedItems={hasUntaggedItems}
              onSearchEssential={searchForEssential}
              defaultFilter={displayedInspection.overview.defaultFilter}
              filterPending={filterPending}
              summary={buildFilterSummaryCopy(displayedInspection.activeFilter)}
              storageSummary={storageSummary}
              clusterSizeBytes={clusterSizeBytes}
              onClusterSizeChange={setClusterSizeBytes}
            />
          </>
        ) : null}

        {activeView ? (
          <>
            <FilesystemSection
              key={`filesystem:${shown.key}`}
              index={/** @type {RowIndex} */ (filesystemIndex)}
              emptyMessage={
                sameFiles
                  ? 'The compared databases have the same files and folders.'
                  : isFiltering
                    ? 'No files or folders match the current filter.'
                    : 'No top-level files or folders were found.'
              }
              detailed={databaseDetailed}
              anchorRowId={anchorOf('filesystem')?.rowId ?? null}
              altAnchorRowId={anchorOf('filesystem')?.altRowId ?? null}
              onAnchorHandled={() => setNodeAnchor(null)}
              searchMatch={globalSearch.currentMatch?.section === 'filesystem' ? globalSearch.currentMatch : null}
              searchQuery={globalSearch.activeQuery}
              onDownloadError={handleDownloadError}
              onViewImage={viewImage}
              onOpenExplorer={comparing ? undefined : openExplorer}
            />

            {activeView.archiveViews.length ? (
              <ArchiveSummariesSection
                key={`archives:${shown.key}`}
                index={/** @type {RowIndex} */ (archivesIndex)}
                emptyMessage={
                  isFiltering
                    ? 'No archive summary entries match the current filter.'
                    : 'This database does not define any archives.'
                }
                detailed={databaseDetailed}
                anchorRowId={anchorOf('archives')?.rowId ?? null}
                altAnchorRowId={anchorOf('archives')?.altRowId ?? null}
                onAnchorHandled={() => setNodeAnchor(null)}
                searchMatch={globalSearch.currentMatch?.section === 'archives' ? globalSearch.currentMatch : null}
                searchQuery={globalSearch.activeQuery}
                onDownloadError={handleDownloadError}
                onViewImage={viewImage}
                onOpenExplorer={comparing ? undefined : openExplorer}
              />
            ) : null}

            {collisionsIndex ? (
              <CollisionsSection
                key={`collisions:${shown.key}`}
                index={collisionsIndex}
                emptyMessage="No path is claimed by more than one database."
                detailed={databaseDetailed}
                anchorRowId={anchorOf('collisions')?.rowId ?? null}
                altAnchorRowId={null}
                onAnchorHandled={() => setNodeAnchor(null)}
                searchMatch={globalSearch.currentMatch?.section === 'collisions' ? globalSearch.currentMatch : null}
                searchQuery={globalSearch.activeQuery}
                onDownloadError={handleDownloadError}
                onViewImage={viewImage}
              />
            ) : null}

            <IssuesSection
              issues={activeView.issues}
              emptyMessage={
                comparing && /** @type {Comparison} */ (comparison).issues.length
                  ? 'The compared databases have the same issues and warnings.'
                  : undefined
              }
            />
          </>
        ) : comparing ? (
          compare.loadingMessage ? (
            <LoadingPanel message={compare.loadingMessage} />
          ) : (
            <ComparePanel compare={compare} catalog={comparisonCatalog} actions={model.compare} />
          )
        ) : loadingMessage ? (
          <LoadingPanel message={loadingMessage} />
        ) : !choice ? (
          <section className="panel empty-screen">
            <p className="section-label">Ready</p>
            <h2>No database loaded yet</h2>
            <p>
              Upload a local database file or open one from the web to inspect its details, files,
              folders, archives, and warnings.
            </p>
          </section>
        ) : null}
      </div>

      {catalogModalOpen ? (
        <CatalogPickerModal
          options={catalogOptions}
          status={catalogDisplayStatus}
          error={runtimeCatalog.error}
          loadedDatabases={databases}
          onClose={model.closeCatalog}
          onOpenDatabases={model.openCatalogSelection}
          onCompareDatabases={model.compareSelection}
        />
      ) : null}

      {choicePickerOpen && choice ? (
        <SourcePickerModal
          choice={choice}
          loadedDatabases={databases}
          onClose={model.closeChoicePicker}
          onOpenDatabases={model.openChoiceSelection}
          onCompareDatabases={model.compareSelection}
        />
      ) : null}

      {compare.adding ? <AddComparedModal compare={compare} catalog={comparisonCatalog} actions={model.compare} /> : null}

      {prompt?.kind === 'loadMode' ? (
        <LoadModeModal
          key={prompt.id}
          loadedDbIds={databases.map(({ inspection: database }) => database.overview.dbId)}
          incomingCount={prompt.incomingCount}
          compared={prompt.compared}
          onLoadAlone={() => model.answerPrompt('replace')}
          onCombine={() => model.answerPrompt('add')}
          onCancel={() => model.answerPrompt(null)}
        />
      ) : null}

      {prompt?.kind === 'replaceLoaded' ? (
        <ReplaceLoadedModal key={prompt.id} conflicts={prompt.conflicts} onAnswer={model.answerPrompt} />
      ) : null}

      {prompt?.kind === 'clearDatabases' ? (
        <ClearDatabasesModal
          key={prompt.id}
          loadedDbIds={shownDatabases.map(({ inspection: database }) => database.overview.dbId)}
          compared={comparing}
          onClear={() => model.answerPrompt(true)}
          onCancel={() => model.answerPrompt(false)}
        />
      ) : null}

      {prompt?.kind === 'filterOverride' ? (
        <FilterOverrideModal
          key={prompt.id}
          currentFilter={prompt.currentFilter}
          nextFilter={prompt.nextFilter}
          onAccept={() => model.answerPrompt(true)}
          onDecline={() => model.answerPrompt(false)}
        />
      ) : null}

      {!comparing && installModalOpen && displayedInspection ? (
        <InstallModal
          dbId={displayedInspection.overview.dbId}
          dbUrl={/** @type {string} */ (displayedInspection.source.requestedUrl)}
          activeFilter={debouncedFilterInput}
          onClose={() => {
            setInstallModalOpen(false);
            if (readLink().at === 'install') {
              writeLinkAnchor('');
            }
          }}
        />
      ) : null}

      {!comparing && installAllOpen && databases.length ? (
        <InstallAllModal
          {...splitInstallableDatabases(databases)}
          filters={sessionInstallFilters({ databases, combinedFilters: debouncedCombinedFilters, filterInput: debouncedFilterInput })}
          onClose={() => {
            setInstallAllOpen(false);
            if (readLink().at === INSTALL_ALL_ANCHOR) {
              writeLinkAnchor('');
            }
          }}
        />
      ) : null}

      {imageViewerOpen ? <ImageViewerModal name={imageViewer.name} url={imageViewer.url} onClose={closeImageViewer} /> : null}

      {!comparing && installDatabase ? (
        <InstallModal
          dbId={installDatabase.dbId}
          dbUrl={/** @type {string} */ (installDatabase.view.source.requestedUrl)}
          activeFilter={installDatabase.effectiveFilter}
          showInstallLink={false}
          onClose={() => setInstallDbId(null)}
        />
      ) : null}

      {filterTerms ? (
        <FilterTermsModal
          key={/** @type {OpenTerms} */ (termsDialog).key}
          intro={
            comparing
              ? 'Keep or exclude the terms of the compared databases in the FILTER they share.'
              : inspection
                ? `Keep or exclude ${inspection.overview.dbId}'s terms in FILTER.`
                : termsTarget === 'main'
                  ? 'Keep or exclude the terms of all databases in the filter they share ([mister]).'
                  : `Keep or exclude ${termsTarget}'s terms in its own filter.`
          }
          terms={filterTerms.terms}
          withoutTerms={filterTerms.withoutTerms}
          combined={comparing || isCombined}
          filter={
            comparing
              ? compare.filters.shared.value
              : inspection
                ? filterInput
                : termsTarget === 'main'
                  ? combinedFilters.shared.value
                  : combinedFilters.overrides[/** @type {string} */ (termsTarget)] ?? ''
          }
          sharedFilter={!comparing && isCombined && termsTarget !== 'main' ? combinedFilters.shared.value : undefined}
          matches={{
            kept: comparing
              ? /** @type {Comparison} */ (comparison).summary.files.total
              : isCombined
                ? /** @type {CombinedView} */ (combinedView).resultCounts.files
                : /** @type {FilteredInspection} */ (displayedInspection).activeFilter.resultCounts.files,
            total: loadedFileCount ?? 0,
            pending:
              loadedFileCount === null ||
              (comparing
                ? compare.filters !== compare.debouncedFilters
                : inspection
                  ? filterPending
                  : combinedFilters !== debouncedCombinedFilters),
            invalid: comparing
              ? /** @type {Comparison} */ (comparison).hasFilterError
              : !isCombined && /** @type {FilteredInspection} */ (displayedInspection).activeFilter.hasError,
          }}
          search={/** @type {OpenTerms} */ (termsDialog).search}
          onFilterChange={
            comparing
              ? model.compare.setFilter
              : inspection
                ? model.setFilterInput
                : termsTarget === 'main'
                  ? model.setSharedFilter
                  : (value) => model.setOwnFilter(/** @type {string} */ (termsTarget), value)
          }
          onSearchChange={(search) => writeLinkAnchor(buildTermsAnchor(termsTarget === 'main' ? null : termsTarget, search))}
          onClose={closeTerms}
        />
      ) : null}

      {explorerTree ? (
        <ExplorerModal
          key={/** @type {OpenExplorer} */ (explorer).key}
          tree={explorerTree}
          initialPath={/** @type {OpenExplorer} */ (explorer).path}
          filtering={isFiltering}
          suspended={downloadErrorOpen}
          onLocationChange={handleExplorerLocation}
          onClose={closeExplorer}
          onDownloadError={handleDownloadError}
        />
      ) : null}

      {downloadErrorOpen ? (
        <DownloadErrorModal
          error={downloadError.error}
          onClose={() => setDownloadError(null)}
        />
      ) : null}

      <p className="app-footer">
        <a className="stealth-link" href="https://github.com/theypsilon" target="_blank" rel="noopener noreferrer">
          © 2026 José Barroso (theypsilon)
        </a>
        <span
          className="stealth-link"
          role="button"
          tabIndex={0}
          onClick={openGlobalSearch}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              openGlobalSearch();
            }
          }}
        >
          Press <kbd>{FIND_SHORTCUT_LABEL}</kbd> to search
        </span>
      </p>
      {globalSearch.open && !pageCovered ? (
        <FindBar
          query={globalSearch.query}
          onQueryChange={globalSearch.setQuery}
          focusToken={globalSearch.focusToken}
          currentIndex={globalSearch.currentMatchIndex}
          totalMatches={globalSearch.totalMatches}
          onNext={globalSearch.goToNextMatch}
          onPrev={globalSearch.goToPrevMatch}
          onJumpTo={globalSearch.jumpToMatch}
          onClose={globalSearch.closeSearch}
        />
      ) : null}
    </main>
  );
}
