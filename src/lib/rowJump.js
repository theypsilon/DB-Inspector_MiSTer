// Jumps to rows, and to sections (sectionJump.js), one at a time. After it scrolls, a jump corrects the
// page's position for a while, as the rows around its own are measured. The next one ends it, in
// whichever section of the page it was, since its corrections would take the page back, and has the page
// settle on its own row instead.

/**
 * @typedef {object} RowJump
 * @property {boolean} interrupts Whether the page was still settling after the jump before: a row that is
 *   on the screen may not stay there.
 * @property {boolean} ended
 * @property {() => void} hold Keeps the section's measured heights from scrolling the page, until it ends.
 * @property {() => void} end
 */

/** @type {RowJump | null} */
let latest = null;

/**
 * @param {{ current: RowJump | null }} holdingRef The section's jump that holds its measured heights.
 * @returns {RowJump}
 */
export function startRowJump(holdingRef) {
  const interrupts = latest !== null && !latest.ended;
  latest?.end();
  /** @type {RowJump} */
  const jump = {
    interrupts,
    ended: false,
    hold() {
      holdingRef.current = jump;
    },
    end() {
      jump.ended = true;
      if (holdingRef.current === jump) {
        holdingRef.current = null;
      }
    },
  };
  latest = jump;
  return jump;
}

/** Ends the jump under way, if any: the page goes somewhere else. */
export function endJump() {
  latest?.end();
}
