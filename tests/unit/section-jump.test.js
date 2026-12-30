import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import { endJump, startRowJump } from '../../src/lib/rowJump.js';
import { jumpToSection } from '../../src/lib/sectionJump.js';

// A page of `height`, in a window of 800, with a section `top` down it, which draws a frame at each
// `step`. `went` has where each scroll to the section took it, and `roundedBy` how much more or less
// than it is the section's place is each time it is asked.
let page;
let section;
let listeners;
let signals;
let pending;
beforeEach(() => {
  page = { scrollY: 0, height: 5000, fonts: 'loaded', went: [], roundedBy: 0 };
  const end = () => page.height - 800;
  section = {
    top: 3000,
    isConnected: true,
    getBoundingClientRect() {
      page.roundedBy *= -1;
      return { top: section.top - page.scrollY + page.roundedBy };
    },
    scrollIntoView(options) {
      assert.deepEqual(options, { block: 'start' });
      page.scrollY = Math.min(section.top, end());
      page.went.push(page.scrollY);
    },
  };
  listeners = new EventTarget();
  signals = [];
  pending = { frames: [], timers: [] };
  globalThis.document = {
    fonts: { get status() { return page.fonts; } },
    documentElement: { get scrollHeight() { return page.height; } },
  };
  globalThis.window = {
    innerHeight: 800,
    get scrollY() { return page.scrollY; },
    addEventListener(type, listener, options) {
      signals.push(options.signal);
      listeners.addEventListener(type, listener, options);
    },
    requestAnimationFrame: (callback) => pending.frames.push(callback),
    setTimeout: (callback) => pending.timers.push(callback),
  };
});
afterEach(() => {
  endJump();
  delete globalThis.document;
  delete globalThis.window;
});

// Whether there was one: a jump that ended asks for no more.
function step() {
  const { frames } = pending;
  pending.frames = [];
  frames.forEach((callback) => callback());
  const { timers } = pending;
  pending.timers = [];
  timers.forEach((callback) => callback());
  return frames.length > 0;
}

function countSteps() {
  let steps = 0;
  while (step()) steps += 1;
  return steps;
}

// Rows above the section are measured, by themselves or with the browser keeping what is on the screen.
function moveSection(by, { kept = false } = {}) {
  section.top += by;
  page.height += by;
  page.scrollY += kept ? by : 0;
}

test('a jump to a section stays on it as what is above it moves, however late, until the page is still', () => {
  jumpToSection(section);
  assert.deepEqual(page.went, [3000]);
  step();
  assert.deepEqual(page.went, [3000]);

  moveSection(-21);
  step();
  assert.deepEqual(page.went, [3000, 2979]);
  // Seven still steps are not enough.
  for (let still = 0; still < 7; still += 1) step();
  moveSection(1590);
  step();
  assert.deepEqual(page.went, [3000, 2979, 4569]);
  // The page kept it in its place.
  moveSection(300, { kept: true });
  step();
  assert.equal(page.scrollY, 4869);
  // Less than a pixel is a move too, though not what a browser rounds a place by.
  moveSection(-0.95);
  step();
  assert.equal(page.scrollY, section.top);

  page.roundedBy = 0.02;
  assert.equal(countSteps(), 8);
  // It is over: what moves now does not take the page anywhere, and it listens to nothing.
  const { scrollY } = page;
  moveSection(500);
  assert.equal(step(), false);
  assert.equal(page.scrollY, scrollY);
  assert.ok(signals.length > 0 && signals.every(({ aborted }) => aborted));
  assert.equal(startRowJump({ current: null }).interrupts, false);
});

test('a section the page ends before is as high as it goes, also as the page gets longer or shorter', () => {
  section.top = 4900;
  jumpToSection(section);
  assert.equal(page.scrollY, 4200);
  // The rows on the screen, above the section, push it out.
  moveSection(1590);
  step();
  assert.equal(page.scrollY, 5790);
  // Something under it goes, and the browser pulls the page back to its end, where it settles.
  const pullBack = () => {
    page.height -= 100;
    page.scrollY = page.height - 800;
  };
  pullBack();
  step();
  assert.equal(countSteps(), 8);

  // Or it does not yet, and it still follows what moves after that.
  jumpToSection(section);
  step();
  pullBack();
  step();
  section.top -= 1000;
  step();
  assert.equal(page.scrollY, section.top);
  assert.equal(countSteps(), 8);
});

test('the fonts can arrive after everything else', () => {
  page.fonts = 'loading';
  jumpToSection(section);
  for (let still = 0; still < 40; still += 1) assert.equal(step(), true);
  page.fonts = 'loaded';
  moveSection(60);
  step();
  assert.equal(page.scrollY, 3060);
  assert.equal(countSteps(), 8);

  // They may never do, nor the page ever be still.
  page.fonts = 'loading';
  jumpToSection(section);
  const steps = countSteps();
  assert.ok(steps > 100 && steps < 400, String(steps));
});

test('it lets go of the page at once when somebody uses it, goes elsewhere, or the section leaves it', () => {
  const elsewhere = {
    'its scrollbar': () => { page.scrollY -= 200; },
    'its scrollbar, to the end': () => { page.scrollY = page.height - 800; },
    'the wheel': () => listeners.dispatchEvent(new Event('wheel')),
    'a click': () => listeners.dispatchEvent(new Event('pointerdown')),
    'a key': () => listeners.dispatchEvent(new Event('keydown')),
    'the other tool': endJump,
    'a jump to a row': () => assert.equal(startRowJump({ current: null }).interrupts, true),
    'another page': () => { section.isConnected = false; },
  };
  for (const [name, act] of Object.entries(elsewhere)) {
    section.isConnected = true;
    jumpToSection(section);
    step();
    act();
    const { scrollY, went } = { scrollY: page.scrollY, went: page.went.length };
    if (name.startsWith('its scrollbar')) step();
    moveSection(-40);
    assert.ok(countSteps() <= 1, name);
    assert.deepEqual([page.scrollY, page.went.length], [scrollY, went], name);
    endJump();
  }
});
