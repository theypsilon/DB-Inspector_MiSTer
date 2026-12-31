import { writeLinkAnchor } from './urlState.js';

// Small interactions of the page, kept out of the components so they can be tested.

/**
 * Enter in a FILTER box applies it by leaving the box, instead of adding a new line.
 * @param {{ key: string, preventDefault: () => void, target: EventTarget }} event
 */
export function blurOnEnter(event) {
  if (event.key !== 'Enter') {
    return false;
  }

  event.preventDefault();
  /** @type {HTMLElement} */ (event.target).blur();
  return true;
}

/**
 * A hint's tooltip toggles on click (for touch), and closes when the pointer leaves or focus moves
 * away ('mouseleave', 'blur').
 * @param {boolean} open
 * @param {string} eventType
 */
export function nextInfoHintOpen(open, eventType) {
  return eventType === 'click' ? !open : false;
}

/**
 * A section's anchor puts the section in the page's link, opens it when it is collapsed, and
 * scrolls to it. `section` is the section's element, if any.
 * @param {{ anchor: string, section: (HTMLElement & { open?: boolean }) | null }} target
 */
export function activateSectionAnchor({ anchor, section }) {
  writeLinkAnchor(anchor);
  if (section) {
    if (section.tagName === 'DETAILS' && !section.open) {
      section.open = true;
    }
    section.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
}
