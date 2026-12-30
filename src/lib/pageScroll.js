// How far the page is scrolled. A dialog keeps the page behind it still by fixing its body in place,
// moved up by as much as the page was scrolled, which leaves the window nothing to scroll.

// Where a dialog holds the page, or null.
let heldAt = /** @type {number | null} */ (null);

export function readPageScroll() {
  return heldAt ?? window.scrollY;
}

/** Scrolls the page, also while a dialog holds it. @param {number} top */
export function scrollPage(top) {
  if (heldAt === null) {
    window.scrollTo(0, top);
    return;
  }

  heldAt = top;
  document.body.style.top = `-${top}px`;
}

/** Scrolls the page by `distance`, also while a dialog holds it. @param {number} distance */
export function scrollPageBy(distance) {
  if (heldAt === null) {
    window.scrollBy(0, distance);
    return;
  }

  scrollPage(heldAt + distance);
}

/** Holds the page where it is, and returns the function that lets go of it. */
export function holdPage() {
  const { style } = document.body;
  const { position, top, width, overflow } = style;
  heldAt = window.scrollY;
  Object.assign(style, { position: 'fixed', top: `-${heldAt}px`, width: '100%', overflow: 'hidden' });
  return () => {
    const scrollY = readPageScroll();
    heldAt = null;
    Object.assign(style, { position, top, width, overflow });
    window.scrollTo(0, scrollY);
  };
}
