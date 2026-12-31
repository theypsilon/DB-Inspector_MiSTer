import { readPageScroll } from './pageScroll.js';
import { startRowJump } from './rowJump.js';
import { runAfterNextPaint } from './utils.js';

// The page has settled once nothing moves for this many steps in a row, in each of which it draws a
// frame: a busy browser takes long to draw the rows around a section and measure them, and time alone
// would run out before they move it.
const STEP_MS = 50;
const STILL_STEPS = 8;
const MAX_STEPS = 200;

/**
 * Goes to a section, and keeps the page on it until it settles: the lists around it hold estimates of
 * their rows' heights at first, and the page's fonts may arrive later. It ends as soon as somebody uses
 * the page, and as any jump does when another one starts (see rowJump.js).
 * @param {HTMLElement} section
 */
export function jumpToSection(section) {
  const jump = startRowJump({ current: null });
  const listeners = new AbortController();
  for (const type of ['wheel', 'pointerdown', 'keydown']) {
    window.addEventListener(type, jump.end, { capture: true, passive: true, signal: listeners.signal });
  }

  // How far the page is scrolled, and how far down it the section is.
  const readPlace = () => {
    const scrollY = readPageScroll();
    return { scrollY, top: section.getBoundingClientRect().top + scrollY };
  };
  const goThere = () => {
    section.scrollIntoView({ block: 'start' });
    return readPlace();
  };

  let last = goThere();
  let stillSteps = 0;
  /** @param {number} stepsLeft */
  const settle = (stepsLeft) => {
    const place = readPlace();
    // Less than a pixel counts as well, since it adds to what the browser rounds a scroll by. The places it
    // gives are rounded too, by far less than this.
    const moved = Math.abs(place.top - last.top) > 0.1;
    const scrolled = Math.abs(place.scrollY - last.scrollY) > 1;
    if (moved || scrolled) {
      stillSteps = 0;
    } else {
      stillSteps += 1;
    }

    const settled = stillSteps >= STILL_STEPS && document.fonts?.status !== 'loading';
    if (jump.ended || settled || stepsLeft === 0 || !section.isConnected || (scrolled && !moved && !wasPulledBack(last, place))) {
      jump.end();
      listeners.abort();
      return;
    }

    if (moved || scrolled) {
      last = goThere();
    }
    runAfterNextPaint(() => settle(stepsLeft - 1), STEP_MS);
  };
  runAfterNextPaint(() => settle(MAX_STEPS), STEP_MS);
}

/**
 * A page that scrolls while the section stays where it was in it was scrolled by hand, with its scrollbar,
 * which sends no other event. Unless the page got shorter: the browser then pulls it back to its end.
 * @param {{ scrollY: number }} last
 * @param {{ scrollY: number }} place
 */
function wasPulledBack(last, place) {
  return place.scrollY < last.scrollY && place.scrollY >= document.documentElement.scrollHeight - window.innerHeight - 1;
}
