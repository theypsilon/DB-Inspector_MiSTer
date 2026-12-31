import { expect, test } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';

// What only a real browser shows of the catalog and the databases it opens: nothing on the page or
// in its dialogs wider than a phone's screen with a long db_id everywhere, combined or compared, nor
// the db_id past its label's round corners; how
// Compare's page lays out what is chosen and the catalog, with its button always on the screen, and how
// four compared databases are laid out and colored; nothing wider than any screen with a long title or
// repository, or an issue about a long path, whose message keeps its room; the catalog's tooltip and focus ring;
// and Clear loading the start page afresh, with Back opening the database again. What the catalog lists
// and selects, its questions, and the combined databases' list are checked in the component and unit
// tests.

const RUNTIME_CATALOG_URL = 'https://raw.githubusercontent.com/theypsilon/Update_All_MiSTer/master/src/update_all/databases.py';
const MULTIDATABASES_CATALOG_URL = 'https://raw.githubusercontent.com/theypsilon/MultiDatabases_MiSTer/main/README.md';
const UPDATE_ALL_URL = 'https://raw.githubusercontent.com/theypsilon/Update_All_MiSTer/db/update_all_db.json';
const PINNED_URL = 'https://raw.githubusercontent.com/theypsilon/MultiDatabases_MiSTer/db/distribution-mister-pinned-linux/db.json.zip';
const JTCORES_URL = 'https://raw.githubusercontent.com/jotego/jtcores_mister/main/jtbindb.json.zip';
const COIN_OP_URL = 'https://raw.githubusercontent.com/Coin-OpCollection/Distribution-MiSTerFPGA/db/db.json.zip';
const EDGE_URL = 'https://raw.githubusercontent.com/MiSTer-devel/Distribution_MiSTer/main/db.json.zip';
const ARCADE_URL = 'https://example.com/catalog/arcade.json';
const EXTRA_URL = 'https://raw.githubusercontent.com/theypsilon/MultiDatabases_MiSTer/db/extra/db.json';
const CUSTOM_URL = 'https://example.com/custom.json';

// Edge Linux comes before the pinned Main Distribution, so "first" and "Update All default" differ.
const RUNTIME_CATALOG_SOURCE = `
self.UPDATE_ALL_MISTER = Database(db_id='update_all_mister', db_url='${UPDATE_ALL_URL}', title='Update All files')
self.MISTER_DEVEL_DISTRIBUTION_MISTER = Database(db_id='distribution_mister', db_url='${EDGE_URL}', title='Main Distribution: MiSTer-devel (Edge Linux)')
self.MISTER_PINNED_LINUX_DISTRIBUTION_MISTER = Database(db_id='distribution_mister', db_url='${PINNED_URL}', title='Main Distribution: MiSTer-devel')
self.JTCORES = Database(db_id='jtcores', db_url='${JTCORES_URL}', title='JTCORES for MiSTer')
self.ARCADE_ROMS = Database(db_id='arcade_roms_db', db_url='${ARCADE_URL}', title='Arcade ROMs Database')
self.COIN_OP_COLLECTION = Database(db_id='Coin-OpCollection/Distribution-MiSTerFPGA', db_url='${COIN_OP_URL}', title='Coin-Op Collection')
`;
const MULTIDATABASES_CATALOG_SOURCE = `
| Database | What it installs | Links |
| --- | --- | --- |
| [Main duplicate](duplicate/) | Duplicate | [Inspect](https://theypsilon.github.io/DB-Inspector_MiSTer/?database-url=${encodeURIComponent(PINNED_URL)}) |
| [Extra](extra/) | Extra files | [Inspect](https://theypsilon.github.io/DB-Inspector_MiSTer/?database-url=${encodeURIComponent(EXTRA_URL)}) |
`;

const DATABASES = [
  [UPDATE_ALL_URL, 'update_all_mister'],
  [EDGE_URL, 'distribution_mister'],
  [PINNED_URL, 'distribution_mister'],
  [JTCORES_URL, 'jtcores'],
  [ARCADE_URL, 'arcade_roms_db'],
  [COIN_OP_URL, 'Coin-OpCollection/Distribution-MiSTerFPGA'],
  [EXTRA_URL, 'extra_db'],
  [CUSTOM_URL, 'distribution_mister'],
];

test.beforeEach(async ({ page }) => {
  await page.route(RUNTIME_CATALOG_URL, (route) => route.fulfill({ status: 200, contentType: 'text/plain', body: RUNTIME_CATALOG_SOURCE }));
  await page.route(MULTIDATABASES_CATALOG_URL, (route) => route.fulfill({ status: 200, contentType: 'text/markdown', body: MULTIDATABASES_CATALOG_SOURCE }));
  for (const [url, dbId] of DATABASES) {
    const json = JSON.stringify({
      db_id: dbId,
      v: 1,
      timestamp: 1710000000,
      base_files_url: 'https://example.com/files/',
      tag_dictionary: { arcade: 0, console: 1 },
      files: { [`cores/${dbId.replaceAll('/', '_')}.rbf`]: { size: 1, hash: dbId, tags: [0] }, 'cores/console.rbf': { size: 2, hash: dbId, tags: [1] } },
      folders: {},
      linux: buildLinux('MiSTer-devel/Distribution_MiSTer', 'a'),
    });
    const zipped = url.endsWith('.zip');
    await page.route(url, (route) =>
      route.fulfill({
        status: 200,
        contentType: zipped ? 'application/zip' : 'application/json',
        body: zipped ? Buffer.from(zipSync({ 'db.json': strToU8(json) })) : json,
      }),
    );
  }
});

test('on a phone, nothing on the page, in the catalog, in the filter terms or in the explorer is wider than the screen', async ({ page }) => {
  const dbId = 'Coin-OpCollection/Distribution-MiSTerFPGA';
  await page.goto('/');

  await test.step('the catalog shows an approximate ID’s tooltip under the pointer, and its search box’s focus ring all round', async () => {
    const catalog = await openCatalog(page, 7);
    const approximation = catalog.locator('.catalog-option').filter({ hasText: 'Extra' }).locator('.catalog-id-approximation');
    await approximation.hover();
    await expect(approximation.getByRole('tooltip')).toBeVisible();
    // The search box's focus ring shows all round, inside what the scrolling body shows.
    await catalog.getByLabel('Search catalog').focus();
    expect(await catalog.getByLabel('Search catalog').evaluate(focusRingShown)).toEqual([true, 'solid', true]);
    // Every database, one per db_id: six, the long db_id among them, each with the same path.
    await catalog.getByRole('button', { name: 'Select all' }).click();
    await catalog.getByRole('button', { name: 'Open 6 selected databases' }).click();
    await expect(page.getByRole('heading', { name: '6 combined databases' })).toBeVisible();
    // One row of the compact list open.
    const row = page.locator('#section-database .combined-database-row').filter({ has: page.getByRole('heading', { name: 'jtcores', exact: true }) });
    await row.locator('summary').click();
    await expect(row.getByText('Loaded from')).toBeVisible();
  });

  await test.step('the page, the own-filter list and a tree row of the long db_id fit a 360px screen', async () => {
    await page.setViewportSize({ width: 360, height: 800 });
    // The databases to give a filter of their own fit it, the long db_id among them, and their
    // list scrolls only up and down. Opened low on the screen, the list scrolls the page to show
    // it whole, and nothing paints over it: neither the FILTER panel's own lines nor the panels below.
    const picker = page.getByRole('button', { name: 'Own filter for a database' });
    await picker.evaluate((button) => window.scrollBy(0, button.getBoundingClientRect().bottom - window.innerHeight + 8));
    await picker.click();
    const choices = page.getByRole('listbox', { name: 'Databases without their own filter' });
    const longest = choices.getByRole('option').filter({ hasText: dbId });
    await expect(longest).toBeVisible();
    // Within a pixel: the page scrolls by whole pixels.
    await expect.poll(() => page.evaluate(() => document.querySelector('.own-filter-popover').getBoundingClientRect().bottom < window.innerHeight + 1)).toBe(true);
    expect(await page.evaluate(findOverOwnFilterList)).toEqual({ belowPanel: true, over: [] });
    await expect.poll(() => page.evaluate(findWiderThanScreen)).toEqual([]);
    expect(await choices.evaluate((list) => list.scrollWidth - list.clientWidth)).toBe(0);
    await longest.click();
    await expect(page.getByLabel(`FILTER for ${dbId}`)).toBeVisible();
    await expect.poll(() => page.evaluate(findWiderThanScreen)).toEqual([]);

    // A tree row of the long db_id, opened with a tap: its database wraps inside the row. The list starts
    // afresh once the filter of its own reaches it, which would close a row opened before.
    await expect(page.getByText('Updating preview...')).toHaveCount(0);
    const row = page.locator('#section-files .tree-entry', { has: page.getByRole('heading', { name: `${dbId.replaceAll('/', '_')}.rbf`, exact: true }) });
    await row.scrollIntoViewIfNeeded();
    await row.locator('h3').click();
    await expect(row.locator('.db-chip')).toBeVisible();
    expect(await row.locator('.db-chip').evaluate((chip) => chip.getBoundingClientRect().right <= chip.closest('.tree-card').getBoundingClientRect().right)).toBe(true);
    await expect.poll(() => page.evaluate(findWiderThanScreen)).toEqual([]);
    await row.locator('h3').click();

    // Under the FILTER boxes, which keep the line's width, their buttons share it.
    const [shared, own, ownTerms, remove] = await Promise.all([
      box(page.getByLabel('FILTER', { exact: true })),
      box(page.getByLabel(`FILTER for ${dbId}`)),
      box(page.getByRole('button', { name: `Terms for ${dbId}` })),
      box(page.locator('.database-filter-row').getByRole('button', { name: 'Remove' })),
    ]);
    expect(own.width).toBe(shared.width);
    expect([ownTerms.y > own.y, ownTerms.width]).toEqual([true, remove.width]);
  });

  await test.step('the filter terms of the long db_id’s own filter scroll only up and down, with the shared filter to include on a line of its own', async () => {
    // A shared filter to include, with a long term.
    await page.getByLabel('FILTER', { exact: true }).fill('arcade !cheats-and-every-other-long-named-extra-of-the-collection');
    await page.getByRole('button', { name: `Terms for ${dbId}` }).click();
    const terms = page.getByRole('dialog', { name: 'Filter terms' });
    const include = terms.locator('.filter-terms-shared');
    await expect(include.locator('code')).toBeVisible();
    // The checkbox beside its words, and the shared filter's terms under them, wrapping.
    const [check, words, sharedTerms, current] = await Promise.all([
      box(include.getByRole('checkbox')),
      box(include.locator('.filter-terms-shared-words > span')),
      box(include.locator('code')),
      box(terms.locator('.filter-terms-current')),
    ]);
    expect([
      check.x + check.width < words.x && Math.abs(check.y + check.height / 2 - (words.y + words.height / 2)) < 1,
      sharedTerms.y >= words.y + words.height && sharedTerms.height > words.height * 2,
      sharedTerms.y + sharedTerms.height <= current.y,
    ]).toEqual([true, true, true]);
    // On a wide screen, where its words and terms fit on one line, the line is still all its own.
    await page.setViewportSize({ width: 1440, height: 960 });
    const [wideInclude, footer, wideCurrent] = await Promise.all([box(include), box(terms.locator('.modal-footer')), box(terms.locator('.filter-terms-current'))]);
    expect([Math.abs(wideInclude.width - footer.width) < 1, wideInclude.height < words.height * 2, wideInclude.y + wideInclude.height <= wideCurrent.y]).toEqual([true, true, true]);
    await page.setViewportSize({ width: 360, height: 800 });
    for (const part of ['.modal-body', '.modal-footer']) {
      expect(await terms.locator(part).evaluate((element) => element.scrollWidth - element.clientWidth), part).toBe(0);
    }
    expect(await terms.evaluate((panel) => panel.getBoundingClientRect().right <= window.innerWidth)).toBe(true);
    // The search box has the focus, and its ring all round: inside what the scrolling body shows.
    expect(
      await terms.getByRole('searchbox', { name: 'Search terms' }).evaluate((input) => {
        const style = getComputedStyle(input);
        const reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        const box = input.getBoundingClientRect();
        const body = input.closest('.modal-body').getBoundingClientRect();
        return [input.matches(':focus-visible'), style.outlineStyle, box.left - reach >= body.left && box.right + reach <= body.right];
      }),
    ).toEqual([true, 'solid', true]);
    await terms.getByRole('button', { name: 'Done' }).click();
    await expect(terms).toHaveCount(0);

    // No filters again, so every database installs every path for the explorer below.
    await page.locator('#section-filter .filter-toolbar').getByRole('button', { name: 'Clear' }).click();
    await page.locator('.database-filter-row').getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByLabel(`FILTER for ${dbId}`)).toHaveCount(0);
    await expect(page.getByLabel('FILTER', { exact: true })).toHaveValue('');
  });

  await test.step('the catalog scrolls only up and down with every database selected, and with the search’s longer labels', async () => {
    const catalog = await openCatalog(page, 7);
    await catalog.getByRole('button', { name: 'Select all' }).click();
    await expect(catalog.getByRole('button', { name: 'Open 6 selected databases' })).toBeVisible();
    expect(await catalog.locator('.modal-body').evaluate((body) => body.scrollWidth - body.clientWidth)).toBe(0);
    await catalog.getByLabel('Search catalog').fill('distribution');
    await expect(catalog.getByRole('button', { name: 'Unselect shown' })).toBeVisible();
    expect(await catalog.locator('.modal-body').evaluate((body) => body.scrollWidth - body.clientWidth)).toBe(0);
    expect(await catalog.getByLabel('Search catalog').evaluate(focusRingShown)).toEqual([true, 'solid', true]);
    await catalog.getByRole('button', { name: 'Close', exact: true }).click();
  });

  await test.step('the explorer fills the screen, and the details of a path every database installs come up from the bottom, the long db_id wrapping', async () => {
    await page.locator('#section-files').getByRole('button', { name: 'Explorer' }).click();
    const explorer = page.getByRole('dialog', { name: 'Explorer' });
    await explorer.getByRole('option', { name: /^cores, folder/ }).dblclick();
    await explorer.getByRole('option', { name: /^console\.rbf, file, 6 versions/ }).click();
    await expect(explorer.getByRole('complementary').locator('.explorer-origins .db-chip', { hasText: dbId })).toBeVisible();
    await expect.poll(() => page.evaluate(findWiderInExplorer)).toEqual([]);
    const panelBox = await explorer.boundingBox();
    await expect
      .poll(async () => {
        const detailsBox = await explorer.getByRole('complementary').boundingBox();
        return [detailsBox.x, detailsBox.width, Math.round(detailsBox.y + detailsBox.height)];
      })
      .toEqual([0, 360, Math.round(panelBox.height)]);
  });
});

// Starts on a fresh page, so it runs beside the test above.
test('on a phone, Compare’s page, a comparison of two versions of a long db_id, and the questions that lead to it are no wider than the screen', async ({ page }) => {
  const dbId = 'Coin-OpCollection/Distribution-MiSTerFPGA';
  const versionUrl = (version) => `https://raw.githubusercontent.com/${dbId}/${version}/a_database_with_a_long_file_name.json.zip`;
  for (const version of ['older', 'newer']) {
    const body = Buffer.from(zipSync({ 'db.json': strToU8(JSON.stringify(buildVersion(dbId, version))) }));
    await page.route(versionUrl(version), (route) => route.fulfill({ status: 200, contentType: 'application/zip', body }));
  }

  await test.step('the page that chooses what to compare: with one database, after an address that fails, and with a list and two databases', async () => {
    const listUrl = `https://raw.githubusercontent.com/${dbId}/lists/a_downloader_with_a_long_file_name.ini`;
    // More databases than there is room for, so some are chosen from it.
    const listed = [[dbId, versionUrl('newer')], ['jtcores', JTCORES_URL], ['arcade_roms_db', ARCADE_URL], ['update_all_mister', UPDATE_ALL_URL]];
    await page.route(versionUrl('missing'), (route) => route.fulfill({ status: 404, body: 'Not found' }));
    await page.route(listUrl, (route) =>
      route.fulfill({ status: 200, contentType: 'text/plain', body: listed.map(([id, url]) => `[${id}]\ndb_url = ${url}\n`).join('\n') }),
    );
    await page.goto(`/#db=${encodeURIComponent(versionUrl('older'))}`);
    await page.locator('#section-database').getByRole('button', { name: 'Compare with…' }).click();
    const chooser = page.locator('.compare-panel');
    const add = async (url) => {
      await chooser.getByLabel('URL', { exact: true }).fill(url);
      await chooser.getByRole('button', { name: 'Add', exact: true }).click();
    };
    await add(versionUrl('missing'));
    await expect(chooser.getByRole('alert')).toContainText(versionUrl('missing'));
    await expectChooserFits(page);
    await add(listUrl);
    await chooser.getByRole('group', { name: 'Databases to choose from' }).getByRole('checkbox', { name: new RegExp(dbId) }).check();
    await expect(chooser.getByRole('status')).toHaveText('Ready to compare, or add another.');
    await expectChooserFits(page);
    await chooser.getByRole('button', { name: 'Compare', exact: true }).click();
  });

  await test.step('the comparison: its cards, its counts, its rows and what differs in one, and its issues', async () => {
    await expect(page.getByRole('heading', { name: '2 compared databases' })).toBeVisible();
    await expectComparisonFits(page);
    // What only one of them has starts compressed.
    await page.locator('#section-files').getByRole('button', { name: 'Open all' }).click();
    await expect(page.locator('#section-files .tree-run').first()).toContainText('Compress');
    await expectComparisonFits(page);
    await page.locator('#section-files .tree-entry h3', { hasText: 'changed' }).first().click();
    await expect(page.locator('#section-files .diff-version').first()).toBeVisible();
    await expectComparisonFits(page);
    // With every detail.
    await page.getByRole('button', { name: 'Detailed toggle' }).click();
    await expect(page.locator('#section-archives .diff-version').first()).toBeAttached();
    await expectComparisonFits(page);
  });

  await test.step('the bar of a run says all it holds, on as many lines as it takes', async () => {
    const files = page.locator('#section-files');
    await files.getByRole('button', { name: 'Close all' }).click();
    for (const name of ['_Arcade', 'older']) {
      await files.locator('.tree-entry', { has: page.getByRole('heading', { name, exact: true }) }).getByRole('button', { name: '+', exact: true }).click();
    }
    const said = files.locator('.tree-run-text', { hasText: '10 folders and 11 files' });
    await expect(said).toBeVisible();
    await expectComparisonFits(page);
    expect(await said.evaluate((text) => text.scrollWidth - text.clientWidth)).toBeLessThanOrEqual(0);
  });

  await test.step('only what is modified, with the choice of its files or its folders', async () => {
    await page.getByRole('group', { name: 'Show' }).getByRole('button', { name: 'Modified' }).click();
    await page.getByRole('group', { name: 'Modified' }).getByRole('button', { name: 'Files' }).click();
    await expect(page.locator('#section-files .diff-version').first()).toBeVisible();
    await expectComparisonFits(page, [4, 3]);
  });

  await test.step('the questions about another version of the database loaded in the inspector', async () => {
    await page.getByRole('link', { name: 'Inspect', exact: true }).click();
    await page.getByLabel('URL', { exact: true }).fill(versionUrl('newer'));
    await page.getByRole('button', { name: 'Fetch database' }).click();
    const combine = page.getByRole('dialog', { name: 'Combine with the loaded databases?' });
    await expect(combine).toBeVisible();
    await expectDialogFits(page, combine);
    await combine.getByRole('button', { name: 'Combine' }).click();
    const replace = page.getByRole('dialog', { name: 'Replace the loaded database?' });
    await expect(replace.getByRole('button', { name: 'Compare the two' })).toBeVisible();
    await expectDialogFits(page, replace);
  });
});

// Starts on a fresh page, so it runs beside the others.
test('Compare’s page has the catalog beside what is chosen on a wide screen, above it on others, and its button always on the screen', async ({ page }) => {
  const [panel, list, compare] = [page.locator('.compare-panel'), page.locator('.compare-panel .modal-list'), page.locator('.compare-panel').getByRole('button', { name: 'Compare', exact: true })];
  const layout = () => panel.evaluate(readChooserLayout);

  await test.step('side by side, all of it fits the screen, and the catalog scrolls apart, to where it was once the page comes back to it', async () => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/#compare');
    await expect(list.getByRole('checkbox')).toHaveCount(7);
    for (const [width, height] of [[1280, 720], [961, 720]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(layout, `${width}x${height}`).toEqual({ beside: true, listScrolls: true, barAtBottom: false, panelOnScreen: true });
      await expect(compare).toBeInViewport({ ratio: 1 });
    }
    await list.evaluate((element) => element.scrollTo(0, 150));
    await page.getByRole('link', { name: 'Inspect', exact: true }).click();
    await expect(list).toHaveCount(0);
    await page.getByRole('link', { name: 'Compare', exact: true }).click();
    await expect.poll(() => list.evaluate((element) => element.scrollTop)).toBe(150);
  });

  await test.step('one above the other, the page scrolls through the catalog, with the button at the bottom of the screen until the panel ends', async () => {
    for (const [width, height] of [[960, 720], [1280, 600], [360, 640]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect.poll(layout, `${width}x${height}`).toEqual({ beside: false, listScrolls: false, barAtBottom: true, panelOnScreen: false });
      await expect(compare).toBeInViewport({ ratio: 1 });
      await panel.evaluate((element) => element.scrollIntoView({ block: 'end' }));
      await expect.poll(async () => (await layout()).panelOnScreen === false && (await list.getByRole('checkbox').last().evaluate((box) => box.getBoundingClientRect().bottom)) < (await compare.boundingBox()).y).toBe(true);
      await expect(compare).toBeInViewport({ ratio: 1 });
    }
  });

  await test.step('the switch and the theme button share the line above the title, at any width', async () => {
    for (const width of [1440, 720, 320]) {
      await page.setViewportSize({ width, height: 720 });
      expect(await page.evaluate(readTopLine), `${width}px`).toEqual({ onScreen: true, apart: true, aboveTitle: true });
    }
  });
});

// Starts on a fresh page, so it runs beside the others.
test('four compared databases are laid out two by two until all fit on a line, each in its color, and are no wider than a phone', async ({ page }) => {
  const dbId = 'Coin-OpCollection/Distribution-MiSTerFPGA';
  const versions = ['first', 'second', 'third', 'fourth'];
  // The last one is of a fork, whose name has nowhere to break in a card; its card says it.
  const fork = 'theypsilonUnofficialDatabases/DistributionWithRetroAchievements';
  const [first, second, third, fourth] = versions.map((version, index) => `https://raw.githubusercontent.com/${index === 3 ? fork : dbId}/${version}/a_database_with_a_long_file_name.json`);
  for (const [index, url] of [first, second, third, fourth].entries()) {
    const database = buildVersion(dbId, versions[index]);
    // A file for each group of them there can be, named after it: AB.mra is in the first two.
    for (const group of ['A', 'B', 'C', 'D', 'AB', 'AC', 'AD', 'BC', 'BD', 'CD', 'ABC', 'ABD', 'ACD', 'BCD']) {
      if (group.includes('ABCD'[index])) {
        database.files[`_Arcade/${group}.mra`] = { size: 1, hash: 'shared' };
      }
    }
    await page.route(url, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(database) }));
  }
  const files = page.locator('#section-files');
  const rowNamed = (name) => files.locator('.tree-entry', { has: page.getByRole('heading', { name, exact: true }) });
  const cards = page.locator('.comparison-card');
  const expectCardsOnLines = async (width, lines) => {
    await page.setViewportSize({ width, height: 960 });
    await expect.poll(() => cards.evaluateAll(countOnEachLine), `${width}px`).toEqual(lines);
    await expect.poll(() => cards.evaluateAll(findWiderThanTheirBox), `${width}px`).toEqual([]);
  };

  await test.step('the cards go two to a line until four fit in one, and what they hold stays in them', async () => {
    await page.goto(`/#db=${first}&db=${second}&db=${third}&db=${fourth}&compare`);
    await expect(page.getByRole('heading', { name: '4 compared databases' })).toBeVisible();
    await expect(cards.last().getByRole('link', { name: fork, exact: true })).toBeVisible();
    for (const [width, lines] of [[1440, [4]], [1300, [4]], [1299, [2, 2]], [768, [2, 2]]]) {
      await expectCardsOnLines(width, lines);
      // Its icon keeps its size beside a name that takes several lines.
      expect(await cards.locator('.github-repo-link svg').evaluateAll((icons) => icons.map((icon) => icon.getBoundingClientRect().width))).toEqual([14, 14, 14, 14]);
    }
  });

  await test.step('the choice of what to show is at the end of the counts while they leave it room, and under them when they do not; Modified adds a line to it, and moves nothing', async () => {
    const [choice, ofModified] = ['Show', 'Modified'].map((name) => page.getByRole('group', { name }));
    const summary = page.locator('.comparison-summary');
    const place = () => summary.evaluate((element) => ['left', 'top'].map((side) => Math.round(element.querySelector('.toggle-choice').getBoundingClientRect()[side] - element.getBoundingClientRect()[side])));
    const height = () => summary.evaluate((element) => Math.round(element.getBoundingClientRect().height));
    for (const [width, beside] of [[1440, true], [1110, true], [1024, false], [768, false]]) {
      await page.setViewportSize({ width, height: 960 });
      await expect.poll(() => summary.evaluate(readSummaryLayout), `${width}px`).toEqual({ beside, inPlace: true, linesUnder: 0 });
      await expect(choice.getByText('Show', { exact: true })).toBeVisible();
      expect(await choice.getByRole('button').evaluateAll(countOnEachLine)).toEqual([4]);

      const [placeBefore, heightBefore] = [await place(), await height()];
      await choice.getByRole('button', { name: 'Modified' }).click();
      await expect.poll(() => summary.evaluate(readSummaryLayout), `${width}px`).toEqual({ beside, inPlace: true, linesUnder: 1 });
      expect(await ofModified.getByRole('button').evaluateAll(countOnEachLine)).toEqual([3]);
      expect(await place(), `${width}px`).toEqual(placeBefore);
      // Beside the counts, its room was there.
      expect(await height() > heightBefore, `${width}px`).toBe(!beside);
      await choice.getByRole('button', { name: 'Differences' }).click();
    }
  });

  await test.step('what one of them has is painted in its color, and what several have, in a stripe of each', async () => {
    const painted = (name) => rowNamed(name).evaluate((row) => getComputedStyle(row, '::before').background);
    await files.getByRole('button', { name: 'Close all' }).click();
    await rowNamed('_Arcade').getByRole('button', { name: '+', exact: true }).click();
    // What the browser makes of a background, to compare it with a row's.
    const backgrounds = await page.evaluate((values) => {
      const probe = document.body.appendChild(document.createElement('i'));
      const read = values.map((value) => {
        probe.style.background = value;
        return getComputedStyle(probe).background;
      });
      probe.remove();
      return read;
    }, ['var(--side-d-row)', 'linear-gradient(90deg, var(--side-a-row) 0% 50%, var(--side-b-row) 50% 100%)']);
    expect(new Set(backgrounds).size).toBe(2);
    expect([await painted('fourth'), await painted('AB.mra')]).toEqual(backgrounds);
  });

  await test.step('the counts of a folder with something for every group take the lines they need, and leave its name its room', async () => {
    for (const width of [1440, 961, 721, 360, 320]) {
      await page.setViewportSize({ width, height: 960 });
      await files.getByRole('button', { name: 'Close all' }).scrollIntoViewIfNeeded();
      const counts = rowNamed('_Arcade').locator('.diff-count');
      await expect(counts).toHaveCount(15);
      await expect.poll(() => files.locator('.tree-title-row:has(> .diff-tally)').evaluateAll(findCountsInTheWay), `${width}px`).toEqual([]);
      expect((await counts.evaluateAll(countOnEachLine)).length, `${width}px`).toBeLessThanOrEqual(4);
    }
  });

  await test.step('on a phone nothing is wider than the screen, and each count is under its column’s name, below what it counts', async () => {
    await expectComparisonFits(page);
    expect(await page.locator('.comparison-table').evaluate(findMisplacedCounts)).toEqual([]);
  });

  await test.step('three share a line; and in the dialog, the four places go two to a line, and what cannot be added is dimmed', async () => {
    await page.getByRole('button', { name: `Remove ${dbId} (fourth)` }).click();
    await expect(cards).toHaveCount(3);
    await expectCardsOnLines(1024, [3]);
    await page.getByRole('button', { name: 'Add database' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a database' });
    const option = (url) => dialog.locator('.catalog-option', { hasText: url });
    const controls = [option(fourth), option(ARCADE_URL), dialog.getByRole('button', { name: 'Choose files' })];
    const opacities = () => Promise.all(controls.map((control) => control.evaluate((element) => getComputedStyle(element).opacity)));
    expect(await opacities()).toEqual(['1', '1', '1']);
    // The catalog scrolls apart, under what is chosen and its search.
    expect(await dialog.locator('.modal-list').evaluate((list) => list.scrollHeight > list.clientHeight)).toBe(true);
    await dialog.getByLabel('URL', { exact: true }).fill(fourth);
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(dialog.getByRole('status')).toHaveText('Ready to compare. Four is the most: remove one to add another.');
    // The one just added can be taken out from here too.
    expect(await opacities()).toEqual(['1', '0.55', '0.55']);
    expect(await dialog.locator('.compare-place').evaluateAll(countOnEachLine)).toEqual([2, 2]);
    await expectDialogFits(page, dialog);
    expect(await page.evaluate(findNamesInColumns)).toEqual([]);
  });
});

// Starts on a fresh page, so it runs beside the others.
test('a db_id, a repository and a path with nowhere to break leave the page no wider than the screen, and an issue’s message its room', async ({ page }) => {
  const dbId = 'theypsilon_unofficial_RetroAchievementsDB';
  const repository = 'theypsilon/RetroAchievementsDatabaseForMiSTerFPGADevices';
  const url = `https://raw.githubusercontent.com/${repository}/db/achievements.json`;
  const [longPath, shortPath] = ['../games/VECTREX/Overlays/Tate/Star_Trek_The_Motion_Picture_90CCW.art', '../outside_newer.txt'];
  const database = buildVersion(dbId, 'newer');
  database.files[longPath] = { size: 1, hash: 'outside' };
  await page.route(url, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(database) }));

  const issues = page.locator('#section-issues .issue');
  const issueAbout = async (path) => (await issues.evaluateAll(readIssueLines)).find(({ about }) => about === path);
  const expectNothingWider = async (boxes) => {
    await expect.poll(() => page.evaluate(findWiderThanScreen)).toEqual([]);
    await expect.poll(() => page.locator(boxes).evaluateAll(findWiderThanTheirBox)).toEqual([]);
  };

  const title = page.getByRole('heading', { name: dbId, exact: true });

  await test.step('on the narrowest screen with the title beside them, the buttons take a second line and the title breaks, from its first line', async () => {
    await page.setViewportSize({ width: 961, height: 800 });
    await page.goto(`/#db=${url}`);
    await expect(title).toBeVisible();
    await expectNothingWider('#section-database');
    expect(await title.evaluate(startsOnFirstLine)).toBe(true);
  });

  await test.step('beside a path with nowhere to break, which breaks, an issue’s message keeps 14rem', async () => {
    await page.setViewportSize({ width: 721, height: 800 });
    await expectNothingWider('#section-issues .issue');
    expect(await issueAbout(longPath)).toMatchObject({ besideLevel: true, messageBeside: true, messageWidth: 224 });
  });

  await test.step('on a phone, the title has the whole width, its repository breaks inside it, and an issue’s message has a line of its own', async () => {
    // 300px stands for larger text on the narrowest phone.
    for (const width of [720, 300, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(() => issues.evaluateAll(findWiderThanTheirBox)).toEqual([]);
      expect(await issueAbout(longPath)).toMatchObject({ messageBeside: false, messageFillsLine: true });
      expect(await issueAbout(shortPath)).toMatchObject({ messageBeside: false, messageFillsLine: true, aboutRows: 1 });
    }
    await expect.poll(() => page.evaluate(findWiderThanScreen)).toEqual([]);
    expect(await title.evaluate((element) => element.clientWidth === element.closest('.overview-header').clientWidth)).toBe(true);
    expect(await page.locator('.overview-title').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  });

  await test.step('on a phone, with Detailed, the hash and the URL of its Linux break inside their card', async () => {
    await page.getByRole('button', { name: 'Detailed toggle' }).click();
    await expect(page.locator('#section-database').getByText('b'.repeat(32), { exact: true })).toBeVisible();
    await expectNothingWider('#section-database .metadata-card');
  });

  await test.step('on a phone, Compare’s page keeps it within its place', async () => {
    await page.locator('#section-database').getByRole('button', { name: 'Compare with…' }).click();
    await expect(page.getByRole('list', { name: 'Databases to compare' }).getByText(dbId, { exact: true })).toBeVisible();
    await expectNothingWider('.compare-chosen, .compare-listed, .compare-bar');
  });

  await test.step('combined with another, an issue goes under its long db_id only when its message would be left with less than 14rem beside it', async () => {
    // A fresh page: going to the same address with only another # would not load it again.
    await page.goto('about:blank');
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto(`/#db=${url}&db=${EXTRA_URL}`);
    await expect(page.getByRole('heading', { name: '2 combined databases' })).toBeVisible();
    await expectNothingWider('#section-issues .issue');
    expect(await issueAbout(longPath)).toMatchObject({ besideLevel: true, messageBeside: true });
    // With room for all of it, an issue takes one line.
    expect(await issueAbout(shortPath)).toMatchObject({ besideLevel: true, messageBeside: true, aboutRows: 1, messageRows: 1 });
    for (const width of [1024, 721]) {
      await page.setViewportSize({ width, height: 800 });
      await expectNothingWider('#section-issues .issue');
      expect(await issueAbout(longPath)).toMatchObject({ besideLevel: false, messageBeside: true });
    }
    expect((await issues.evaluateAll(readIssueLines)).filter(({ messageWidth }) => messageWidth < 224)).toEqual([]);
    await page.setViewportSize({ width: 1024, height: 800 });
    expect(await issueAbout(shortPath)).toMatchObject({ besideLevel: true, messageBeside: true });
  });

  await test.step('on a phone, the warning about the Linux both install, with their hashes, stays inside its issue, what the cards say in them, and the db_id in its label', async () => {
    await expect(issues.filter({ hasText: '2 databases install Linux' })).toContainText(`${dbId} (261203 · ${'b'.repeat(32)})`);
    await page.setViewportSize({ width: 320, height: 800 });
    await expectNothingWider('#section-issues .issue, .combined-database-card');
    expect(await page.locator('.db-chip').evaluateAll(findTextPastCorners)).toEqual([]);
  });

  await test.step('and what the rows of the compact list say, in them', async () => {
    await page.goto('about:blank');
    await page.goto(`/#db=${url}&db=${EXTRA_URL}&db=${JTCORES_URL}&db=${ARCADE_URL}`);
    const row = page.locator('.combined-database-row').first();
    await row.locator('summary').click();
    await expect(row.getByRole('link', { name: repository, exact: true })).toBeVisible();
    await expectNothingWider('.combined-database-row');
    expect(await page.locator('.db-chip').evaluateAll(findTextPastCorners)).toEqual([]);
  });
});

test('Clear loads the start page afresh, and Back opens the database again', async ({ page }) => {
  await page.goto(`/#db=${JTCORES_URL}`);
  await expect(page.getByRole('heading', { name: 'jtcores', exact: true })).toBeVisible();

  await test.step('on a phone, the header of a database alone fits the screen: the Detailed toggle, Install, Compare with… and Clear database wrap', async () => {
    await page.setViewportSize({ width: 360, height: 800 });
    await expect.poll(() => page.evaluate(findWiderThanScreen)).toEqual([]);
    await page.setViewportSize({ width: 1440, height: 960 });
  });

  await test.step('Clear loads the page again without its link, keeping nothing of the session, and Back opens the database again', async () => {
    // A database fetched from a URL the catalog does not have joins it, for this session only.
    await page.getByLabel('URL').fill(CUSTOM_URL);
    await page.getByRole('button', { name: 'Fetch database' }).click();
    await page.getByRole('dialog', { name: 'Combine with the loaded databases?' }).getByRole('button', { name: 'Load alone' }).click();
    await expect(page.getByText('8 entries available')).toBeVisible();

    await page.getByRole('button', { name: 'Clear database' }).click();
    await page.getByRole('dialog', { name: 'Clear the loaded database?' }).getByRole('button', { name: 'Clear', exact: true }).click();
    await page.waitForURL((url) => url.pathname === '/' && !url.hash);
    await expect(page.getByText('7 entries available')).toBeVisible();
    await expect(page.locator('#section-database')).toHaveCount(0);
    await expect(page.locator('.hero-compact')).toHaveCount(0);

    await page.goBack();
    await expect(page.getByRole('heading', { name: 'distribution_mister', exact: true })).toBeVisible();
    await expect.poll(() => new URL(page.url()).hash).toBe(`#db=${CUSTOM_URL}`);
  });
});

// The page of a comparison, at a phone's widths: no wider than the screen, nor its parts than theirs. What to show
// of it takes a line as wide as the counts, and so does what Modified adds: `choices` is the buttons of each.
async function expectComparisonFits(page, choices = [4]) {
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => page.evaluate(findWiderThanScreen), `${width}px`).toEqual([]);
    // The cards, the versions of a field and the bars of runs hide what does not fit in them.
    await expect.poll(() => page.locator('.comparison-card, .diff-versions, .tree-run, .toggle-choice').evaluateAll(findWiderThanTheirBox), `${width}px`).toEqual([]);
    const shown = page.locator('.comparison-summary .toggle-choice');
    await expect.poll(() => shown.locator('button').evaluateAll(countOnEachLine), `${width}px`).toEqual(choices);
    expect(await shown.evaluateAll((all) => all.map((choice) => choice.offsetWidth - choice.closest('.comparison-summary').clientWidth)), `${width}px`).toEqual(choices.map(() => 0));
    await expect.poll(() => page.locator('.tree-title-row:has(> .diff-tally)').evaluateAll(findCountsInTheWay), `${width}px`).toEqual([]);
    await expect.poll(() => page.evaluate(findNamesInColumns), `${width}px`).toEqual([]);
  }
}

// A dialog, or its parts, at the same widths.
async function expectDialogFits(page, dialog) {
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => dialog.evaluateAll(findWiderThanTheirBox), `${width}px`).toEqual([]);
  }
}

// Compare's page while its databases are being chosen, at the same widths. Its header has a copy button,
// whose tooltip reaches past it.
async function expectChooserFits(page) {
  await expectDialogFits(page, page.locator('.compare-chosen, .compare-listed, .compare-bar'));
  await expect.poll(() => page.evaluate(findWiderThanScreen)).toEqual([]);
  expect(await page.evaluate(findNamesInColumns)).toEqual([]);
}

// Runs in the page, on Compare's panel: whether what is chosen and the catalog are side by side, the
// catalog scrolls apart, the bar with the button is at the bottom of the screen, and the whole panel is
// on it.
function readChooserLayout(panel) {
  const [chosen, listed, bar] = ['.compare-chosen', '.compare-listed', '.compare-bar'].map((part) => panel.querySelector(part).getBoundingClientRect());
  const list = panel.querySelector('.modal-list');
  const { top, bottom } = panel.getBoundingClientRect();
  return {
    beside: chosen.right < listed.left && Math.abs(listed.top - top) < 40,
    listScrolls: list.scrollHeight > list.clientHeight,
    barAtBottom: Math.abs(bar.bottom - window.innerHeight) < 1,
    panelOnScreen: top >= 0 && bottom <= window.innerHeight,
  };
}

// Runs in the page: whether the switch and the theme button are on the screen, apart, and above the title.
function readTopLine() {
  const [tools, theme, title] = ['.tool-switch', '.theme-menu-button', 'h1'].map((part) => document.querySelector(part).getBoundingClientRect());
  return {
    onScreen: tools.left >= 0 && theme.right <= window.innerWidth,
    apart: tools.right < theme.left,
    aboveTitle: Math.max(tools.bottom, theme.bottom) <= title.top,
  };
}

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

// Runs in the page, on dialogs, cards or other boxes: what in them reaches past them, or holds text or
// anything else wider than itself, unless it says so with an ellipsis.
function findWiderThanTheirBox(boxes) {
  return boxes.flatMap((box) => {
    const { left, right } = box.getBoundingClientRect();
    return [...box.querySelectorAll('*')]
      .filter((element) => {
        const { left: from, right: to } = element.getBoundingClientRect();
        // Inline elements have no width of their own to compare, and an input scrolls its text.
        const overflows =
          element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1 && element.localName !== 'input' && getComputedStyle(element).textOverflow !== 'ellipsis';
        // A <wbr> has no width, and is placed anywhere.
        return element.checkVisibility() && to > from && (overflows || to > right + 0.5 || from < left - 0.5);
      })
      .map((element) => `<${element.localName} class="${element.getAttribute('class') ?? ''}"> ${element.textContent.slice(0, 60)}`);
  });
}

// Runs in the page, on labels: those whose text, on any of its lines, reaches past their round corners.
function findTextPastCorners(labels) {
  return labels
    .filter((label) => {
      const { left, right, top, bottom, height } = label.getBoundingClientRect();
      const radius = Math.min(parseFloat(getComputedStyle(label).borderTopLeftRadius), height / 2);
      const range = document.createRange();
      range.selectNodeContents(label);
      return [...range.getClientRects()].some((line) => {
        const [across, down] = [radius - Math.min(line.left - left, right - line.right), radius - Math.min(line.top - top, bottom - line.bottom)];
        return line.width > 0 && across > 0 && down > 0 && Math.hypot(across, down) > radius;
      });
    })
    .map((label) => label.textContent);
}

// Runs in the page: the names that can break (breakableId) inside a flex box, whose parts Firefox lays
// out in columns.
function findNamesInColumns() {
  return [...document.querySelectorAll('wbr')]
    .map(({ parentElement }) => parentElement)
    .filter((name) => getComputedStyle(name).display.includes('flex'))
    .map((name) => name.textContent);
}

// Runs in the page, on a title with a link icon: whether its text starts on its first line.
function startsOnFirstLine(title) {
  const text = [...title.childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, 1);
  return range.getBoundingClientRect().top - title.getBoundingClientRect().top < parseFloat(getComputedStyle(title).lineHeight) / 2;
}

// Runs in the page, on the lines of issues: what each is about, whether that is on the line of its level
// (and db_id), where its message is and how wide, and how many lines each takes.
function readIssueLines(lines) {
  return lines.map((line) => {
    const [level, about, message] = ['.issue-level', 'strong', 'strong + span'].map((part) => line.querySelector(part));
    const [levelBox, aboutBox, messageBox] = [level, about, message].map((part) => part.getBoundingClientRect());
    const { paddingLeft, paddingRight, lineHeight } = getComputedStyle(line);
    // Side by side, both are as tall as the taller: their text says how many lines each takes.
    const rows = (part) => {
      const range = document.createRange();
      range.selectNodeContents(part);
      return Math.round(range.getBoundingClientRect().height / parseFloat(lineHeight));
    };
    return {
      about: about.textContent,
      besideLevel: aboutBox.top < levelBox.bottom,
      messageBeside: messageBox.top < aboutBox.bottom && messageBox.left - aboutBox.right > 8,
      messageWidth: Math.round(messageBox.width),
      messageFillsLine: Math.abs(messageBox.width - (line.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight))) < 1,
      aboutRows: rows(about),
      messageRows: rows(message),
    };
  });
}

// Runs in the page, on the lines of folders with counts: those that leave their name less than 7rem, cut
// a count, or have one over something else.
function findCountsInTheWay(lines) {
  const least = 7 * parseFloat(getComputedStyle(document.documentElement).fontSize);
  const overlap = (one, other) => one.left < other.right - 0.5 && other.left < one.right - 0.5 && one.top < other.bottom - 0.5 && other.top < one.bottom - 0.5;
  return lines
    .filter((line) => {
      const name = line.querySelector('h3');
      const tally = line.querySelector('.diff-tally');
      const room = line.getBoundingClientRect();
      const counts = [...tally.children].map((count) => count.getBoundingClientRect());
      const others = [...line.children].filter((part) => part !== tally).map((part) => part.getBoundingClientRect());
      const cut = counts.some(({ left, right, bottom }) => left < room.left - 0.5 || right > room.right + 0.5 || bottom > room.bottom + 0.5);
      return name.clientWidth < Math.min(least, name.scrollWidth) || cut || counts.some((count) => others.some((other) => overlap(count, other)));
    })
    .map((line) => line.textContent);
}

// Runs in the page, on the counts of a comparison and the choice of what to show of it: whether the choice is
// beside the counts, and at the end of their line, or at the start of one of its own.
function readSummaryLayout(summary) {
  const boxOf = (element) => element.getBoundingClientRect();
  const [table, { left, right }] = [boxOf(summary.querySelector('.comparison-table')), boxOf(summary)];
  const [choice, ...others] = [...summary.querySelectorAll('.toggle-choice')].map(boxOf);
  const beside = choice.left > table.right;
  const near = (one, other) => Math.abs(one - other) < 1;
  // Each of the others on a line of its own under it, as wide as it is; the last one, beside the table, down to its end.
  const under = others.every((box) => box.top > choice.bottom && near(box.left, choice.left) && near(box.right, choice.right)) && (!beside || !others.length || near(others.at(-1).bottom, table.bottom));
  // The buttons of each fill it, but for the few pixels around them.
  const filled = [...summary.querySelectorAll('.toggle-choice')].every((group) => boxOf(group).right - boxOf(group.lastElementChild).right < 6);
  const inPlace = beside ? near(choice.right, right) && choice.bottom < table.bottom : near(choice.left, left) && choice.top > table.bottom;
  return { beside, inPlace: under && filled && inPlace, linesUnder: others.length };
}

// Runs in the page, on boxes laid out in lines: how many each line has.
function countOnEachLine(boxes) {
  const tops = boxes.map((box) => Math.round(box.getBoundingClientRect().top));
  return [...new Set(tops)].map((top) => tops.filter((other) => other === top).length);
}

// Runs in the page, on the counts of a comparison: the rows where what is counted does not have the
// line to itself, or its counts are not on one line below it, each at the end of its column.
function findMisplacedCounts(table) {
  const ends = [...table.querySelectorAll('thead th')].map((title) => Math.round(title.getBoundingClientRect().right));
  return [...table.querySelectorAll('tbody tr')]
    .filter((row) => {
      const [name, ...counts] = [...row.cells].map((cell) => cell.getBoundingClientRect());
      const placed = counts.every(({ top, right }, index) => top >= name.bottom - 0.5 && Math.abs(top - counts[0].top) < 0.5 && Math.round(right) === ends[index]);
      return !placed || Math.abs(name.width - row.getBoundingClientRect().width) > 0.5;
    })
    .map((row) => row.textContent);
}

// Versions of a database with a long db_id: files, folders, tags, archives and issues that differ,
// under long names.
function buildVersion(dbId, version) {
  const newer = version === 'newer';
  const long = 'A Very Long Arcade Name That Goes On (World, Revision 12, Alternate Set)';
  const shared = '_Arcade/_alternatives of many arcade games';
  const many = Object.fromEntries(Array.from({ length: 150 }, (_, index) => [`${shared}/${long} ${version} ${index}.mra`, { size: index, hash: `${version}${index}` }]));
  const archive = (id, revision) => ({
    description: `${long}, with everything it needs`,
    format: 'zip',
    extract: 'all',
    target_folder: `games/${id}/`,
    archive_file: { url: `https://github.com/${dbId}/releases/download/${revision}/${id}.zip`, size: 4096, hash: revision.repeat(8) },
    summary_inline: { files: { [`games/${id}/${long}.bin`]: { arc_id: id, size: 1, hash: revision.repeat(8) } }, folders: {} },
  });
  return {
    db_id: dbId,
    v: 1,
    timestamp: newer ? 1720000000 : 1710000000,
    base_files_url: `https://raw.githubusercontent.com/${dbId}/${(newer ? 'b' : 'a').repeat(40)}/`,
    default_options: { filter: `[MiSTer] !${version}_games_that_only_run_vertically` },
    files: {
      [`${shared}/${long} changed.mra`]: { size: newer ? 2000 : 1000, hash: version.repeat(6), tags: ['arcade', `${version}_games_that_only_run_vertically`] },
      ...many,
      [`_Arcade/${version}/${long}.mra`]: { size: 1, hash: version },
      ...Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`_Arcade/${version}/${long} ${index}/${long}.mra`, { size: 1, hash: version }])),
      [`../outside_${version}.txt`]: { size: 1, hash: 'outside' },
    },
    folders: { _Arcade: { tags: ['arcade'] }, [shared]: {}, [`_Arcade/${version}`]: {} },
    archives: { an_archive_with_quite_a_long_id: archive('an_archive_with_quite_a_long_id', newer ? 'v2.0' : 'v1.0'), [`archive_only_in_the_${version}_version`]: archive(version, 'v1.0') },
    linux: buildLinux(dbId, newer ? 'b' : 'c'),
  };
}

// The Linux a database installs, with a hash that has nowhere to break and a URL as long as real ones.
function buildLinux(repository, letter) {
  return { version: '261203', hash: letter.repeat(32), size: 135177725, url: `https://github.com/${repository}/releases/download/all_releases/linux_release_20261203.7z` };
}

// Runs in the page, on a focused input in a dialog: whether its focus ring shows, how it is drawn,
// and whether it is all inside what the dialog's scrolling body shows.
function focusRingShown(input) {
  const style = getComputedStyle(input);
  const reach = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
  const box = input.getBoundingClientRect();
  const body = input.closest('.modal-body').getBoundingClientRect();
  return [input.matches(':focus-visible'), style.outlineStyle, box.left - reach >= body.left && box.right + reach <= body.right && box.top - reach >= body.top];
}

// Runs in the page. Whether the own-filter picker's list reaches past its panel onto the panels
// below, and what paints over it, at points 10px apart across it (inside its rounded corners).
function findOverOwnFilterList() {
  const popover = document.querySelector('.own-filter-popover');
  const box = popover.getBoundingClientRect();
  const inset = parseFloat(getComputedStyle(popover).borderTopLeftRadius) + 1;
  const over = new Set();
  for (let y = box.top + inset; y < box.bottom - inset; y += 10) {
    for (let x = box.left + inset; x < box.right - inset; x += 10) {
      const hit = document.elementFromPoint(x, y);
      if (hit && !popover.contains(hit)) {
        over.add(`<${hit.localName} class="${hit.getAttribute('class') ?? ''}">`);
      }
    }
  }
  return { belowPanel: box.bottom > document.getElementById('section-filter').getBoundingClientRect().bottom, over: [...over] };
}

// Runs in the page. Nothing when the explorer fits the screen and nothing in it scrolls sideways;
// otherwise what does not.
function findWiderInExplorer() {
  const panel = document.querySelector('.explorer-panel');
  const problems = panel.getBoundingClientRect().right > window.innerWidth ? ['the explorer is wider than the screen'] : [];
  for (const part of panel.querySelectorAll('.explorer-bar, .explorer-items, .explorer-details')) {
    if (part.scrollWidth > part.clientWidth) {
      problems.push(`.${part.className.split(' ')[0]} is ${part.scrollWidth - part.clientWidth}px wider than its place`);
    }
  }
  return problems;
}

async function openCatalog(page, entryCount) {
  await page.getByRole('button', { name: 'Browse catalog' }).click();
  const catalog = page.getByRole('dialog', { name: 'Browse database catalog' });
  await expect(catalog.getByText(`${entryCount} of ${entryCount} entries`)).toBeVisible();
  return catalog;
}

function box(locator) {
  return locator.boundingBox();
}
