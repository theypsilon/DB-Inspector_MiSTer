import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

// What only a real browser shows of uploads: files and folders dropped from disk, as the operating
// system drops them, reaching the page with their paths and adding up in the Upload card's list,
// whose bars fill and fade away and whose rows fit a phone. What the page does with the files it is
// given (which it reads, what it offers and opens, the questions it asks) is checked in the unit and
// component tests.

const database = (dbId, files) => ({ db_id: dbId, v: 1, timestamp: 1710000000, base_files_url: 'https://example.com/files/', tag_dictionary: { arcade: 0 }, files, folders: {} });
const ALPHA_FORK = database('alpha', { 'fork.rbf': { size: 2 } });
const BETA = database('beta', { 'beta.rbf': { size: 3 } });
const DELTA = database('delta', { 'delta.rbf': { size: 4 } });
const LONG_NAME = 'Coin-OpCollection_Distribution-MiSTerFPGA_with_a_long_file_name';

test('files and folders dropped from disk reach the page, and add up in the Upload card', async ({ page }, testInfo) => {
  const picker = page.getByRole('dialog', { name: 'Choose databases from your files' });
  const rows = page.locator('.staged-upload');
  await page.goto('/');

  await test.step('drops add up: a folder offers the databases in every folder inside it, by their paths, beside a file dropped after it', async () => {
    const folder = testInfo.outputPath('more');
    writeFiles(folder, { 'x/delta.json': JSON.stringify(DELTA), 'y/alpha-fork.json': JSON.stringify(ALPHA_FORK), 'readme.md': '# More' });
    const loose = testInfo.outputPath(`${LONG_NAME}.json`);
    fs.writeFileSync(loose, JSON.stringify(BETA));
    await dropFromDisk(page, [folder]);
    await expect(rows).toHaveCount(1);
    await dropFromDisk(page, [loose]);
    await expect(rows).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Open 3 databases…' })).toBeEnabled();
    await page.getByRole('button', { name: 'Open 3 databases…' }).click();
    await expect.poll(() => selectedNames(page)).toEqual(['delta (more/x/delta.json)', 'alpha (more/y/alpha-fork.json)', `beta (${LONG_NAME}.json)`]);
    await picker.getByRole('button', { name: 'Close', exact: true }).click();
  });

  await test.step('each read item\'s bar fills, then fades away, and each item is one line, within a phone\'s screen with a long name in it', async () => {
    // Each bar fills from empty as its row comes in, even when its item was read before it was drawn;
    // past that, each spans its track.
    expect(await rows.evaluateAll((items) => items.map((item) => getComputedStyle(item.querySelector('.staged-upload-fill')).animationName))).toEqual([
      'staged-upload-fill',
      'staged-upload-fill',
    ]);
    await expect
      .poll(() => rows.evaluateAll((items) => items.map((item) => Math.round(item.querySelector('.staged-upload-fill').getBoundingClientRect().width - item.querySelector('.staged-upload-bar').getBoundingClientRect().width))))
      .toEqual([0, 0]);
    // Then each fades away, only once its fill is over.
    expect(
      await rows.evaluateAll((items) =>
        items.map((item) => {
          const bar = getComputedStyle(item.querySelector('.staged-upload-bar'));
          return [bar.animationName, parseFloat(bar.animationDelay) >= parseFloat(getComputedStyle(item.querySelector('.staged-upload-fill')).animationDuration)];
        }),
      ),
    ).toEqual([
      ['staged-upload-bar-out', true],
      ['staged-upload-bar-out', true],
    ]);
    const opacities = () => rows.evaluateAll((items) => items.map((item) => getComputedStyle(item.querySelector('.staged-upload-bar')).opacity));
    await expect.poll(opacities).toEqual(['0', '0']);
    // Visitors who ask for less motion get neither: a bar takes its value at once, and is gone once its item is read.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const animations = () => rows.evaluateAll((items) => items.map((item) => ['.staged-upload-fill', '.staged-upload-bar'].map((part) => getComputedStyle(item.querySelector(part)).animationName)));
    expect(await animations()).toEqual([
      ['none', 'none'],
      ['none', 'none'],
    ]);
    expect(await opacities()).toEqual(['0', '0']);
    await page.emulateMedia({ reducedMotion: null });
    // Runs in the page: whether each row's name, status and remove button share one line, and
    // whether a name cut short keeps its end whole, inside its place.
    const lines = () =>
      rows.evaluateAll((items) =>
        items.map((item) => {
          const middle = (element) => {
            const box = element.getBoundingClientRect();
            return box.top + box.height / 2;
          };
          const name = item.querySelector('.staged-upload-name');
          const parts = [name, item.querySelector('.staged-upload-status'), item.querySelector('.staged-upload-remove')].map(middle);
          const start = item.querySelector('.staged-upload-name-start');
          const end = item.querySelector('.staged-upload-name-end');
          // Its text's own width, in fractions of a pixel: shrinking by any of them shows an ellipsis.
          const text = document.createRange();
          text.selectNodeContents(end);
          return {
            oneLine: Math.max(...parts) - Math.min(...parts) < 2,
            size: getComputedStyle(item.querySelector('.staged-upload-size')).display !== 'none',
            cut: Boolean(start) && start.scrollWidth > start.clientWidth,
            endWhole: end.getBoundingClientRect().right <= name.getBoundingClientRect().right + 0.5 && text.getBoundingClientRect().width <= end.getBoundingClientRect().width + 0.01,
          };
        }),
      );
    expect(await lines()).toEqual([
      { oneLine: true, size: true, cut: false, endWhole: true },
      { oneLine: true, size: true, cut: true, endWhole: true },
    ]);
    await page.setViewportSize({ width: 360, height: 800 });
    await expect.poll(() => page.evaluate(findWiderThanScreen)).toEqual([]);
    // There too, the long name gives way from its start, its end whole, and is whole in its tooltip;
    // sizes give their room to names.
    await expect.poll(lines).toEqual([
      { oneLine: true, size: false, cut: false, endWhole: true },
      { oneLine: true, size: false, cut: true, endWhole: true },
    ]);
    await expect(rows.nth(1).locator('.staged-upload-name')).toHaveAttribute('title', `${LONG_NAME}.json`);
    await page.setViewportSize({ width: 1440, height: 960 });
  });

  await test.step('a single dropped file opens with Open', async () => {
    const loose = testInfo.outputPath('beta.json');
    fs.writeFileSync(loose, JSON.stringify(BETA));
    await page.goto('about:blank');
    await page.goto('/');
    await dropFromDisk(page, [loose]);
    await page.getByRole('button', { name: 'Open database' }).click();
    await expect(page.getByRole('heading', { name: 'beta', exact: true })).toBeVisible();
    await expect(picker).toHaveCount(0);
  });
});

// Runs in the page. Nothing when the page fits the screen; otherwise by how much it does not, and
// each element that sticks out past the screen's edge while its parent does not.
function findWiderThanScreen() {
  const overflow = document.documentElement.scrollWidth - window.innerWidth;
  if (overflow <= 0) {
    return [];
  }
  const sticksOut = (element) => element.getBoundingClientRect().right > window.innerWidth;
  const culprits = [...document.body.querySelectorAll('*')]
    .filter((element) => sticksOut(element) && !sticksOut(element.parentElement))
    .map((element) => `<${element.localName} class="${element.getAttribute('class') ?? ''}"> ${element.textContent.slice(0, 60)}`);
  return [`${overflow}px wider than the screen`, ...culprits];
}

function writeFiles(root, files) {
  for (const [relativePath, content] of Object.entries(files)) {
    const filePath = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }
}

// Drops files and folders from disk on the upload card, as the operating system would.
async function dropFromDisk(page, paths) {
  const cdp = await page.context().newCDPSession(page);
  await page.locator('.dropzone').scrollIntoViewIfNeeded();
  const box = await page.locator('.dropzone').boundingBox();
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const data = { items: [], files: paths, dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await cdp.send('Input.dispatchDragEvent', { type, ...point, data });
  }
  await cdp.detach();
}

function selectedNames(page) {
  return page
    .getByRole('checkbox', { checked: true })
    .evaluateAll((boxes) => boxes.map((box) => box.getAttribute('aria-label')).filter(Boolean));
}
