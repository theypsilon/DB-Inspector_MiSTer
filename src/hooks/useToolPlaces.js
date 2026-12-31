import { useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react';
import { readPageScroll, scrollPage } from '../lib/pageScroll.js';
import { endJump } from '../lib/rowJump.js';

/** @import { AppModel, AppState, Tool } from '../model/appModel.js' */

/** Where the page is in a tool (see readPlace). @typedef {{ scrollY: number, listTops: number[], sectionsOpen: boolean[] }} Place */

/**
 * Where the page is in a tool: how far it is scrolled, and the lists with a scrollbar of their own, and
 * which of its sections are open.
 * @returns {Place}
 */
function readPlace() {
  return {
    scrollY: readPageScroll(),
    listTops: Array.from(findLists(), ({ scrollTop }) => scrollTop),
    sectionsOpen: Array.from(findSections(), ({ open }) => open),
  };
}

function findLists() {
  return document.querySelectorAll('main .modal-list');
}

/** @returns {NodeListOf<HTMLDetailsElement>} */
function findSections() {
  return document.querySelectorAll('main details');
}

/** The tool shows what it showed then, so its sections and lists are the same ones. @param {Place} place */
function returnTo({ scrollY, listTops, sectionsOpen }) {
  findSections().forEach((section, index) => {
    section.open = sectionsOpen[index] ?? section.open;
  });
  findLists().forEach((list, index) => {
    list.scrollTop = listTops[index] ?? 0;
  });
  scrollPage(scrollY);
}

/**
 * The tools share the page, so each is shown again where the page was in it. What an action shows anew
 * (`arrivals`, see appModel.js) starts at the top.
 * @param {AppModel} model
 * @param {Pick<AppState, 'tool' | 'arrivals'>} state
 */
export default function useToolPlaces(model, { tool, arrivals }) {
  const placesRef = useRef(/** @type {Partial<Record<Tool, Place>>} */ ({}));
  // What the page shows, until it renders what the model changed.
  const shownRef = useRef({ tool, arrivals });

  useLayoutEffect(
    () =>
      model.subscribe(() => {
        const { tool: shownTool } = shownRef.current;
        if (model.getState().tool !== shownTool) {
          placesRef.current[shownTool] = readPlace();
        }
      }),
    [model],
  );

  const settle = useEffectEvent(() => {
    const before = shownRef.current;
    shownRef.current = { tool, arrivals };
    if (arrivals !== before.arrivals) {
      endJump();
      scrollPage(0);
    } else if (tool !== before.tool) {
      endJump();
      returnTo(placesRef.current[tool] ?? { scrollY: 0, listTops: [], sectionsOpen: [] });
    }
  });
  useEffect(() => {
    settle();
  }, [tool, arrivals]);
}
