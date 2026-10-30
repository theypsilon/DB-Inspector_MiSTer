import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

// What only a real browser shows of uploads: files and folders dropped from disk, as the operating
// system drops them, reaching the page with their paths and adding up in the Upload card's list,
// whose bars fill and whose rows fit a phone. What the page does with the files it is given (which
// it reads, what it offers and opens, the questions it asks) is checked in the unit and component
// tests.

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

  await test.step('each read item\'s bar is full, and the list fits a phone\'s screen with a long name in it', async () => {
    // Past the bars' fill transition, each spans its track.
    await expect
      .poll(() => rows.evaluateAll((items) => items.map((item) => Math.round(item.querySelector('.staged-upload-fill').getBoundingClientRect().width - item.querySelector('.staged-upload-bar').getBoundingClientRect().width))))
      .toEqual([0, 0]);
    await page.setViewportSize({ width: 360, height: 800 });
    await expect.poll(() => page.evaluate(findWiderThanScreen)).toEqual([]);
    // The long name is cut short in its row, whole in its tooltip.
    const name = rows.nth(1).locator('.staged-upload-name');
    await expect(name).toHaveAttribute('title', `${LONG_NAME}.json`);
    expect(await name.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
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
