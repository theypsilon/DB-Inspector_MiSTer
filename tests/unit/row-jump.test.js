import assert from 'node:assert/strict';
import test from 'node:test';

import { endJump, startRowJump } from '../../src/lib/rowJump.js';

test('one jump to a row at a time: the next one ends it, from any section of the page, and knows it was still settling', () => {
  const [files, archives] = [{ current: null }, { current: null }];
  const first = startRowJump(archives);
  assert.deepEqual([first.ended, archives.current], [false, null]);
  // From when it scrolls, it keeps its section's measured heights from moving the page.
  first.hold();
  assert.equal(archives.current, first);

  const second = startRowJump(files);
  assert.deepEqual([first.ended, archives.current, second.interrupts], [true, null, true]);
  second.hold();
  const third = startRowJump(files);
  assert.deepEqual([second.ended, files.current, third.interrupts], [true, null, true]);
  third.hold();
  // A late end of the one before is not its own.
  second.end();
  assert.deepEqual([third.ended, files.current], [false, third]);
  third.end();
  assert.deepEqual([third.ended, files.current], [true, null]);

  // With nothing left to settle, there is nothing to interrupt.
  const last = startRowJump(files);
  assert.equal(last.interrupts, false);
  // The page going elsewhere ends it as well.
  last.hold();
  endJump();
  assert.deepEqual([last.ended, files.current], [true, null]);
  assert.equal(startRowJump(files).interrupts, false);
  endJump();
});
