import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import { holdPage, readPageScroll, scrollPage, scrollPageBy } from '../../src/lib/pageScroll.js';

// A page that scrolls as a browser's does: once its body is fixed, there is nothing to scroll.
let style;
let scrolled;
beforeEach(() => {
  style = { position: '', top: '', width: '', overflow: 'clip' };
  scrolled = 0;
  globalThis.document = { body: { style } };
  globalThis.window = {
    get scrollY() {
      if (style.position === 'fixed') scrolled = 0;
      return scrolled;
    },
    scrollTo(_left, top) {
      scrolled = style.position === 'fixed' ? 0 : top;
    },
    scrollBy(_left, distance) {
      this.scrollTo(0, scrolled + distance);
    },
  };
});
afterEach(() => {
  delete globalThis.document;
  delete globalThis.window;
});

test('a dialog holds the page where it is, and lets go of it there, as it was', () => {
  scrollPage(1234.5678);
  assert.equal(readPageScroll(), 1234.5678);
  const release = holdPage();
  assert.deepEqual(style, { position: 'fixed', top: '-1234.5678px', width: '100%', overflow: 'hidden' });
  assert.deepEqual([window.scrollY, readPageScroll()], [0, 1234.5678]);
  release();
  assert.deepEqual(style, { position: '', top: '', width: '', overflow: 'clip' });
  assert.deepEqual([window.scrollY, readPageScroll()], [1234.5678, 1234.5678]);
});

test('a page scrolled while a dialog holds it is there once the dialog closes', () => {
  scrollPage(300);
  const release = holdPage();
  scrollPage(900);
  assert.deepEqual([style.top, readPageScroll()], ['-900px', 900]);
  release();
  assert.deepEqual([window.scrollY, style.top], [900, '']);
  // The next dialog holds it from there. Rows measured above the screen move it, held or not.
  scrollPageBy(-21);
  const again = holdPage();
  assert.equal(readPageScroll(), 879);
  scrollPageBy(40);
  assert.deepEqual([style.top, readPageScroll()], ['-919px', 919]);
  again();
  assert.equal(window.scrollY, 919);
});
