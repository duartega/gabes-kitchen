const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');

const DAY = '2026-03-10';
// 2026-03-10 is PDT (UTC-7); build epoch ms for a Pacific wall-clock time on DAY.
const pt = (h, m) => Date.UTC(2026, 2, 10, h + 7, m);

async function setup(page, fn, arg) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.waitForFunction(() => window.GabesKitchen && window.GabesKitchen.isReady());
  await page.evaluate(({ DAY }) => {
    const GK = window.GabesKitchen;
    GK.__mockSignIn();
    const s = GK.getState();
    s.days = {};
    s.pantry = [];
    s.weights = {};
    GK.setGoals({ kcal: 1700, protein: 150, fiberMin: 25, fiberMax: 30 });
    GK.setDate(DAY);
    GK.setTab('today');
  }, { DAY });
  if (fn) await page.evaluate(fn, arg);
}
const entries = (page, d = DAY) => page.evaluate((x) => window.GabesKitchen.getState().days[x] || [], d);

test.describe('Phase 4 features', () => {
  test('settings goals drive the rings and persist in state', async ({ page }) => {
    await setup(page);
    await page.click('[data-action="toggle-menu"]');
    await page.click('[data-testid="settings-btn"]');
    await page.fill('[data-testid="goal-kcal"]', '2000');
    await page.fill('[data-testid="goal-protein"]', '180');
    await page.fill('[data-testid="goal-fiber-min"]', '28');
    await page.fill('[data-testid="goal-fiber-max"]', '35');
    await page.click('[data-testid="settings-save"]');
    const goals = await page.evaluate(() => window.GabesKitchen.getState().goals);
    expect(goals).toEqual({ kcal: 2000, protein: 180, fiberMin: 28, fiberMax: 35 });
    await page.evaluate(() => window.GabesKitchen.setTab('today'));
    await expect(page.locator('.ring-card').nth(0)).toContainText('2000 under');
    await expect(page.locator('.ring-card').nth(1)).toContainText('180 g short');
    await page.evaluate(() => window.GabesKitchen.setTab('settings'));
    await page.click('[data-testid="settings-reset"]');
    expect(await page.evaluate(() => window.GabesKitchen.getState().goals.kcal)).toBe(1700);
  });

  test('batch cooking: yield math, countdown, undo restores', async ({ page }) => {
    await setup(page);
    await page.click('[data-testid="tab-pantry"], .tabbar [data-id="pantry"]');
    await page.click('[data-testid="new-batch"]');
    await page.fill('[data-testid="batch-name"]', 'Chicken breast');
    await page.fill('[data-testid="batch-raw"]', '66');
    await page.fill('[data-testid="batch-cooked"]', '49');
    await page.fill('[data-testid="batch-size"]', '8');
    await page.fill('[data-testid="ing-0-name"]', '66 oz raw chicken');
    await page.fill('[data-testid="ing-0-kcal"]', '2244');
    await page.fill('[data-testid="ing-0-protein"]', '429');
    await page.fill('[data-testid="ing-0-carbs"]', '0');
    await page.fill('[data-testid="ing-0-fat"]', '49');
    await page.fill('[data-testid="ing-0-fiber"]', '0');
    await expect(page.locator('[data-testid="batch-preview"]')).toContainText('6.1 portions');
    await expect(page.locator('[data-testid="batch-preview"]')).toContainText('10.8 oz raw');
    await page.click('[data-testid="batch-save"]');
    const b = await page.evaluate(() => window.GabesKitchen.getState().pantry[0]);
    expect(b.kind).toBe('batch');
    const info = await page.evaluate((x) => window.GabesKitchen.batchInfo(x), b);
    // 8 oz cooked = 8 * 66/49 = 10.78 oz raw equivalent; share = 8/49 of the batch
    expect(info.rawEq).toBeCloseTo(10.8, 1);
    expect(info.per.kcal).toBeCloseTo(2244 * 8 / 49, 0);
    expect(info.per.protein).toBeCloseTo(429 * 8 / 49, 0);
    expect(info.yieldPct).toBe(74);
    await expect(page.locator(`[data-testid="batch-left-${b.id}"]`)).toHaveText('6.1 of 6.1 left');
    await page.click(`[data-testid="log-portion-${b.id}"]`);
    await expect(page.locator(`[data-testid="batch-left-${b.id}"]`)).toHaveText('5.1 of 6.1 left');
    await page.click(`[data-testid="log-portion-${b.id}"]`);
    await expect(page.locator(`[data-testid="batch-left-${b.id}"]`)).toHaveText('4.1 of 6.1 left');
    const list = await entries(page);
    expect(list).toHaveLength(1);
    expect(list[0].qty).toBe(2);
    expect(list[0].batchId).toBe(b.id);
    // delete the logged line with undo: portions come back, then go away again on undo
    await page.evaluate(() => window.GabesKitchen.setTab('today'));
    await page.click('.log-row .log-meta');
    await page.click('[data-testid="entry-remove"]');
    await page.evaluate(() => window.GabesKitchen.setTab('pantry'));
    await expect(page.locator(`[data-testid="batch-left-${b.id}"]`)).toHaveText('6.1 of 6.1 left');
    await page.click('[data-testid="toast-undo"]');
    await expect(page.locator(`[data-testid="batch-left-${b.id}"]`)).toHaveText('4.1 of 6.1 left');
  });

  test('batch by portion count with a library ingredient', async ({ page }) => {
    await setup(page, () => {
      const s = window.GabesKitchen.getState();
      s.foods.rice = { id: 'rice', name: 'Rice', kcal: 200, protein: 4, carbs: 45, fat: 0.5, fiber: 1, category: 'recipe', servingLabel: '1 cup' };
    });
    await page.evaluate(() => window.GabesKitchen.setTab('pantry'));
    await page.click('[data-testid="new-batch"]');
    await page.fill('[data-testid="batch-name"]', 'Rice pot');
    await page.fill('[data-testid="batch-cooked"]', '40');
    await page.click('[data-testid="mode-count"]');
    await page.fill('[data-testid="batch-count"]', '4');
    await page.selectOption('[data-testid="batch-lib"]', 'rice');
    await page.fill('[data-testid="batch-lib-qty"]', '4');
    await page.click('[data-testid="batch-add-lib"]');
    await expect(page.locator('[data-testid="batch-preview"]')).toContainText('200 cal');
    await page.click('[data-testid="batch-save"]');
    const b = await page.evaluate(() => window.GabesKitchen.getState().pantry[0]);
    expect(b.portionMode).toBe('count');
    await expect(page.locator(`[data-testid="batch-kcal-${b.id}"]`)).toHaveText('200');
    await expect(page.locator(`[data-testid="batch-left-${b.id}"]`)).toHaveText('4 of 4 left');
  });

  test('quick add with blank carbs/fat is unknown and shows the warning', async ({ page }) => {
    await setup(page);
    await page.click('[data-testid="add-food-btn"]');
    await page.click('[data-testid="quick-add-btn"]');
    await page.fill('[data-testid="quick-name"]', 'Protein bar');
    await page.fill('[data-testid="quick-kcal"]', '230');
    await page.fill('[data-testid="quick-protein"]', '20');
    await page.click('[data-testid="quick-save"]');
    const list = await entries(page);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ quick: true, kcal: 230, protein: 20, carbs: null, fat: null, fiber: null });
    expect(Object.keys(await page.evaluate(() => window.GabesKitchen.getState().foods))).not.toContain(list[0].id);
    await expect(page.locator('[data-testid="macros-incomplete"]')).toBeVisible();
    await expect(page.locator('[data-testid="macros-incomplete"]')).toContainText('Protein bar');
    // a true 0 is not unknown
    await page.evaluate(({ DAY }) => {
      const s = window.GabesKitchen.getState();
      s.days[DAY] = [{ id: 'z', name: 'Diet soda', qty: 1, kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, category: 'drink', times: [] }];
      window.GabesKitchen.render();
    }, { DAY });
    await expect(page.locator('[data-testid="macros-incomplete"]')).toHaveCount(0);
  });

  test('legacy Uncrustable logged with 0 carbs/fat counts as incomplete', async ({ page }) => {
    await setup(page, ({ DAY }) => {
      const s = window.GabesKitchen.getState();
      s.days[DAY] = [{ id: 'u', name: 'Uncrustable', qty: 1, kcal: 210, protein: 6, carbs: 0, fat: 0, fiber: 0, category: 'snack', estimated: true, times: [] }];
      window.GabesKitchen.render();
    }, { DAY });
    await expect(page.locator('[data-testid="macros-incomplete"]')).toContainText('Uncrustable');
    await expect(page.locator('[data-testid="unknown-u"]')).toBeVisible();
    // entering real numbers in the edit sheet clears it
    await page.click('.log-row .log-meta');
    await page.fill('form[data-action="save-entry"] [name="carbs"]', '28');
    await page.fill('form[data-action="save-entry"] [name="fat"]', '9');
    await page.click('[data-testid="entry-update"]');
    await expect(page.locator('[data-testid="macros-incomplete"]')).toHaveCount(0);
  });

  test('meal groups by Pacific time with an Unknown time bucket', async ({ page }) => {
    await setup(page, ({ DAY, t }) => {
      const s = window.GabesKitchen.getState();
      const mk = (id, name, times) => ({ id, name, qty: 1, kcal: 100, protein: 10, carbs: 5, fat: 2, fiber: 1, category: 'snack', times });
      s.days[DAY] = [
        mk('a', 'Oats', [t.b]), mk('b', 'Burrito', [t.l]), mk('c', 'Late lunch bowl', [t.ll]),
        mk('d', 'Salmon', [t.d]), mk('e', 'Mystery', []), mk('f', 'Late cookie', [t.late]), mk('g', 'Pasta', [t.d2])
      ];
      window.GabesKitchen.render();
    }, { DAY, t: { b: pt(10, 29), l: pt(10, 30), ll: pt(16, 0), d: pt(16, 30), d2: pt(21, 29), late: pt(21, 30) } });
    const groups = await page.$$eval('section.meal-group', (els) => els.map((el) => el.getAttribute('data-testid')));
    expect(groups).toEqual(['meal-breakfast', 'meal-lunch', 'meal-dinner', 'meal-snacks', 'meal-unknown']);
    await expect(page.locator('[data-testid="meal-breakfast"]')).toContainText('Oats');
    await expect(page.locator('[data-testid="meal-lunch"]')).toContainText('Burrito');
    await expect(page.locator('[data-testid="meal-lunch"]')).toContainText('Late lunch bowl');
    await expect(page.locator('[data-testid="meal-dinner"]')).toContainText('Salmon');
    await expect(page.locator('[data-testid="meal-dinner"]')).toContainText('Pasta');
    await expect(page.locator('[data-testid="meal-snacks"]')).toContainText('Late cookie');
    await expect(page.locator('[data-testid="meal-unknown"]')).toContainText('Mystery');
  });

  test('trends: 30-day hit rate, streaks, weight log', async ({ page }) => {
    await setup(page, ({ DAY }) => {
      const GK = window.GabesKitchen, s = GK.getState();
      const add = (iso, p) => { s.days[iso] = [{ id: 'p' + iso, name: 'Shake', qty: 1, kcal: 1500, protein: p, carbs: 10, fat: 5, fiber: 26, category: 'drink', times: [] }]; };
      const back = (n) => { const d = new Date(DAY + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
      // hits on DAY-0..-2 (3-day streak), miss on -3, hits on -4..-8 (best 5), miss -9
      [0, 1, 2].forEach((n) => add(back(n), 160));
      add(back(3), 100);
      [4, 5, 6, 7, 8].forEach((n) => add(back(n), 150));
      add(back(9), 90);
      add(back(40), 200);
      GK.setTab('week');
    }, { DAY });
    await expect(page.locator('[data-testid="protein-hit-rate"]')).toHaveText('80%');
    await expect(page.locator('[data-testid="protein-streak"]')).toHaveText('3 days');
    await expect(page.locator('.trend-stat').filter({ hasText: 'Protein streak' })).toContainText('best 5');
    await expect(page.locator('[data-testid="log-streak"]')).toHaveText('10 days');
    await expect(page.locator('[data-testid="protein-chart"] rect')).toHaveCount(30);
    await page.click('[data-testid="range-7"]');
    await expect(page.locator('[data-testid="protein-chart"] rect')).toHaveCount(7);
    await page.fill('[data-testid="weight-input"]', '182.4');
    await page.click('[data-testid="weight-save"]');
    expect(await page.evaluate(({ DAY }) => window.GabesKitchen.getState().weights[DAY].lb, { DAY })).toBe(182.4);
    await expect(page.locator('[data-testid="weight-card"]')).toContainText('182.4 lb');
    await page.click(`[data-testid="weight-del-${DAY}"]`);
    expect(await page.evaluate(({ DAY }) => window.GabesKitchen.getState().weights[DAY], { DAY })).toBeUndefined();
  });

  test('scanner custom amount: grams and half servings', async ({ page }) => {
    await setup(page, () => {
      const s = window.GabesKitchen.getState();
      s.foods.pb = { id: 'pb', name: 'Peanut butter', kcal: 190, protein: 7, carbs: 7, fat: 16, fiber: 2, category: 'snack', servingLabel: '2 tbsp (32 g)', servingGrams: 32, barcode: '012345678905' };
    });
    const scanKnown = async () => {
      await page.click('[data-testid="add-food-btn"]');
      await page.click('[data-testid="scan-btn-add"]');
      await page.fill('#gk-bc', '012345678905');
      await page.press('#gk-bc', 'Enter');
      await expect(page.locator('[data-testid="scan-known"]')).toBeVisible();
    };
    await scanKnown();
    await page.fill('[data-testid="scan-log-grams"]', '16');
    await page.click('[data-testid="scan-known-log"]');
    let list = await entries(page);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ foodId: 'pb', qty: 1, kcal: 95, protein: 3.5, servingLabel: '16 g' });
    await scanKnown();
    await page.fill('[data-testid="scan-servings"]', '1.5');
    await page.click('[data-testid="scan-known-log"]');
    list = await entries(page);
    expect(list).toHaveLength(2);
    expect(list[1]).toMatchObject({ foodId: 'pb', qty: 1.5, kcal: 190 });
  });

  test('scanned product stores serving grams and can log 0.5 servings', async ({ page }) => {
    await page.route('**/world.openfoodfacts.org/**', (route) => route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ status: 1, product: { product_name: 'Test Bar', brands: 'Acme', serving_size: '40 g', nutriments: { 'energy-kcal_100g': 400, proteins_100g: 25, carbohydrates_100g: 40, fat_100g: 15, fiber_100g: 5, 'energy-kcal_serving': 160, proteins_serving: 10, carbohydrates_serving: 16, fat_serving: 6, fiber_serving: 2 } } })
    }));
    await setup(page);
    await page.click('[data-testid="add-food-btn"]');
    await page.click('[data-testid="scan-btn-add"]');
    await page.fill('#gk-bc', '0098765432109');
    await page.press('#gk-bc', 'Enter');
    await expect(page.locator('[data-testid="scan-save"]')).toBeVisible();
    await page.fill('[data-testid="scan-servings"]', '0.5');
    await page.click('[data-testid="scan-save-log"]');
    const foods = await page.evaluate(() => Object.values(window.GabesKitchen.getState().foods).filter((f) => f.barcode));
    const bar = foods.find((f) => /Test Bar/.test(f.name));
    expect(bar.servingGrams).toBe(40);
    const list = await entries(page);
    expect(list[0]).toMatchObject({ qty: 0.5, kcal: 160 });
  });

  test('edit sheet layout: labels, no overflow, + Add time, 44px buttons', async ({ page }) => {
    await setup(page, ({ DAY, t }) => {
      const s = window.GabesKitchen.getState();
      s.days[DAY] = [{ id: 'e1', name: 'Eggs', qty: 1, kcal: 140, protein: 12, carbs: 1, fat: 10, fiber: 0, category: 'recipe', times: [t] }];
      window.GabesKitchen.render();
    }, { DAY, t: pt(8, 15) });
    await page.click('.log-row .log-meta');
    const sheet = page.locator('[data-testid="edit-entry-sheet"]');
    await expect(sheet).toBeVisible();
    const sizes = await sheet.locator('label').evaluateAll((ls) => [...new Set(ls.map((l) => getComputedStyle(l).fontSize + '/' + getComputedStyle(l).textTransform))]);
    expect(sizes).toEqual(['11px/uppercase']);
    await expect(sheet.locator('input[data-time]')).toHaveCount(1);
    await page.click('[data-testid="add-time"]');
    await expect(sheet.locator('input[data-time]')).toHaveCount(2);
    const overflow = await page.evaluate(() => {
      const body = document.querySelector('[data-testid="edit-entry-sheet"] .sheet-body').getBoundingClientRect();
      return [...document.querySelectorAll('[data-testid="edit-entry-sheet"] input, [data-testid="edit-entry-sheet"] button')]
        .filter((el) => { const r = el.getBoundingClientRect(); return r.width && (r.right > body.right - 8 || r.left < body.left + 8); }).length;
    });
    expect(overflow).toBe(0);
    for (const id of ['entry-update', 'entry-remove']) {
      const box = await page.locator(`[data-testid="${id}"]`).boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    const [upd, accent] = await page.locator('[data-testid="entry-update"]').evaluate((b) => {
      const probe = document.createElement('div');
      probe.style.backgroundColor = 'var(--accent)';
      document.body.appendChild(probe);
      const a = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return [getComputedStyle(b).backgroundColor, a];
    });
    expect(upd).toBe(accent);
    await page.locator('[data-testid="edit-entry-sheet"] input[data-time]').nth(1).fill('2026-03-10T12:05');
    await page.click('[data-testid="entry-update"]');
    const e = (await entries(page))[0];
    expect(e.times).toHaveLength(2);
    expect(e.times).toContain(pt(12, 5));
    await expect(page.locator('[data-testid="meal-breakfast"]')).toContainText('Eggs');
  });

  test('fast typing in search keeps every character, even across a re-render', async ({ page }) => {
    await setup(page, () => {
      const s = window.GabesKitchen.getState();
      for (let i = 0; i < 300; i++) s.foods['bulk' + i] = { id: 'bulk' + i, name: 'Bulk food ' + i, kcal: 100, protein: 5, carbs: 10, fat: 3, fiber: 1, category: 'snack', servingLabel: '1' };
      s.foods.zz = { id: 'zz', name: 'Chocolate chip cookie', kcal: 200, protein: 2, carbs: 30, fat: 9, fiber: 1, category: 'snack', servingLabel: '1' };
      window.GabesKitchen.setTab('library');
    });
    const input = page.locator('[data-testid="library-search"]');
    const handle = await input.elementHandle();
    await input.focus();
    // a Firestore snapshot arriving mid-typing calls render()
    const typing = page.keyboard.type('chocolate chip', { delay: 15 });
    await page.waitForTimeout(80);
    await page.evaluate(() => window.GabesKitchen.render());
    await typing;
    await expect(input).toHaveValue('chocolate chip');
    expect(await handle.evaluate((el) => el.isConnected && document.activeElement === el)).toBe(true);
    await expect(page.locator('[data-testid="library-results"] .food-card')).toHaveCount(1);
    await expect(page.locator('[data-testid="library-results"]')).toContainText('Chocolate chip cookie');
    // add sheet uses the same box
    await page.evaluate(() => window.GabesKitchen.setTab('today'));
    await page.click('[data-testid="add-food-btn"]');
    const sheetInput = page.locator('.sheet [data-testid="library-search"]');
    await sheetInput.focus();
    await page.keyboard.type('bulk food 29', { delay: 10 });
    await expect(sheetInput).toHaveValue('bulk food 29');
    await expect(page.locator('.sheet [data-testid="library-results"] .food-card')).toHaveCount(11);
    // tapping Add with the keyboard still up logs right away
    await page.click('.sheet [data-testid="add-bulk29"]');
    expect((await entries(page)).map((e) => e.foodId)).toContain('bulk29');
  });

  test('rules: wildcard covers the new collections and keeps the uid lock', async () => {
    const rules = fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8');
    expect(rules).toMatch(/match \/users\/\{userId\}\/\{document=\*\*\}/);
    expect(rules).toContain('JMy5UMSNCYg6I3hYJ7DEn7dbGhL2');
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    // every Firestore path the app touches is under users/{uid}
    const paths = [...html.matchAll(/fb\.(?:doc|collection)\(fb\.db,\s*"([^"]+)"/g)].map((m) => m[1]);
    expect(paths.length).toBeGreaterThan(5);
    expect(new Set(paths)).toEqual(new Set(['users']));
    expect(html).toMatch(/"weights"/);
    expect(html).toMatch(/"pantry"/);
  });
});

test.describe('Phase 4 on a touch phone (390px)', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test('tap through quick add, pantry, trends, settings', async ({ page }) => {
    await setup(page);
    await page.tap('[data-testid="add-food-btn"]');
    await page.tap('[data-testid="quick-add-btn"]');
    await page.fill('[data-testid="quick-kcal"]', '300');
    await page.fill('[data-testid="quick-protein"]', '25');
    await page.tap('[data-testid="quick-save"]');
    await expect(page.locator('[data-testid="macros-incomplete"]')).toBeVisible();
    await page.tap('.tabbar [data-id="pantry"]');
    await expect(page.locator('[data-testid="new-batch"]')).toBeVisible();
    await page.tap('.tabbar [data-id="week"]');
    await expect(page.locator('[data-testid="protein-chart"]')).toBeVisible();
    await page.tap('[data-action="toggle-menu"]');
    await page.tap('[data-testid="settings-btn"]');
    await expect(page.locator('[data-testid="settings-form"]')).toBeVisible();
    const widths = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
    expect(widths[0]).toBeLessThanOrEqual(widths[1]);
    // search box: tap Add while the keyboard is up
    await page.tap('.tabbar [data-id="library"]');
    await page.tap('[data-testid="library-search"]');
    await page.keyboard.type('apple', { delay: 10 });
    await expect(page.locator('[data-testid="library-search"]')).toHaveValue('apple');
  });
});
