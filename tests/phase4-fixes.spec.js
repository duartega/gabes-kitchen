const { test, expect } = require('@playwright/test');

const DAY = '2026-03-10';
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
    GK.setDate(DAY);
    GK.setTab('today');
    // Stand-in Firestore surface: captures listeners and counts network retries.
    window.__fb = { retries: 0, listeners: {} };
    window.GKFirebase = Object.assign(window.GKFirebase || {}, {
      onSnapshot: (ref, opts, next) => { window.__fb.listeners[ref] = next; return () => {}; },
      disableNetwork: () => { window.__fb.retries++; return Promise.resolve(); },
      enableNetwork: () => Promise.resolve()
    });
  }, { DAY });
  if (fn) await page.evaluate(fn, arg);
}
const sync = (page, fn, arg) => page.evaluate(fn, arg);
const indicator = (page) => page.locator('[data-testid="save-indicator"]');

test.describe('Phase 4 fixes', () => {
  test('sync: cache-first snapshot is "Connecting", server snapshot is "Synced", not "Offline"', async ({ page }) => {
    await setup(page);
    await sync(page, ({ s }) => window.GabesKitchen.__sync.note('days', s), { s: { metadata: { fromCache: true, hasPendingWrites: false } } });
    await sync(page, () => window.GabesKitchen.__sync.update());
    await expect(indicator(page)).toHaveAttribute('data-state', 'connecting');
    await expect(indicator(page)).not.toHaveText(/Offline/);
    await sync(page, () => { window.GabesKitchen.__sync.note('days', { metadata: { fromCache: false, hasPendingWrites: false } }); window.GabesKitchen.__sync.update(); });
    await expect(indicator(page)).toHaveAttribute('data-state', 'synced');
    await expect(indicator(page)).toHaveText('Synced');
  });

  test('sync: a write shows Syncing until acked, then Synced', async ({ page }) => {
    await setup(page);
    await sync(page, () => {
      const S = window.GabesKitchen.__sync;
      S.note('days', { metadata: { fromCache: false, hasPendingWrites: false } });
      S.track(new Promise((r) => { window.__ack = r; }), 'day');
    });
    await expect(indicator(page)).toHaveAttribute('data-state', 'syncing');
    await sync(page, () => window.__ack());
    await expect(indicator(page)).toHaveAttribute('data-state', 'synced');
  });

  test('sync: metadata-only snapshot flips pending→acked without a re-render', async ({ page }) => {
    await setup(page, () => window.GabesKitchen.__sync.listen('days', 'daysRef', false, () => {}));
    await sync(page, () => window.__fb.listeners.daysRef({ metadata: { fromCache: false, hasPendingWrites: true }, docChanges: () => [{}], forEach: () => {} }));
    await expect(indicator(page)).toHaveAttribute('data-state', 'syncing');
    const before = await page.evaluate(() => { window.__mainEl = document.querySelector('main'); return true; });
    expect(before).toBe(true);
    await sync(page, () => window.__fb.listeners.daysRef({ metadata: { fromCache: false, hasPendingWrites: false }, docChanges: () => [], forEach: () => {} }));
    await expect(indicator(page)).toHaveAttribute('data-state', 'synced');
    expect(await page.evaluate(() => window.__mainEl === document.querySelector('main'))).toBe(true);
  });

  test('sync: offline only when the browser is offline', async ({ page }) => {
    await setup(page);
    await sync(page, () => { window.GabesKitchen.__sync.note('days', { metadata: { fromCache: false, hasPendingWrites: false } }); window.GabesKitchen.__sync.update(); });
    await page.context().setOffline(true);
    await expect(indicator(page)).toHaveAttribute('data-state', 'offline');
    await expect(indicator(page)).toHaveText('Offline, will sync');
    await page.context().setOffline(false);
    await expect(indicator(page)).toHaveAttribute('data-state', 'synced');
  });

  test('sync: stuck writes trigger network retries, then "Sync delayed"', async ({ page }) => {
    await setup(page);
    await sync(page, () => {
      const S = window.GabesKitchen.__sync;
      S.setRetryMs([150, 150, 150]);
      S.note('days', { metadata: { fromCache: false, hasPendingWrites: false } });
      S.track(new Promise(() => {}), 'day');
    });
    await expect(indicator(page)).toHaveAttribute('data-state', 'syncing');
    await expect.poll(() => page.evaluate(() => window.__fb.retries)).toBeGreaterThanOrEqual(2);
    await expect(indicator(page)).toHaveAttribute('data-state', 'stalled');
    await expect(indicator(page)).toHaveText('Sync delayed, retrying');
  });

  test('sync: a rejected write surfaces an error and tapping retries', async ({ page }) => {
    await setup(page);
    await sync(page, () => {
      const S = window.GabesKitchen.__sync;
      S.note('days', { metadata: { fromCache: false, hasPendingWrites: false } });
      S.track(Promise.reject(Object.assign(new Error('quota exceeded'), { code: 'resource-exhausted' })), 'day');
    });
    await expect(indicator(page)).toHaveAttribute('data-state', 'error');
    await expect(page.locator('[data-testid="toast"]')).toContainText("Couldn't save day to the cloud: resource-exhausted");
    await expect(indicator(page)).toHaveAttribute('title', /quota exceeded/);
    await indicator(page).click();
    await expect(indicator(page)).toHaveAttribute('data-state', 'synced');
    expect(await page.evaluate(() => window.__fb.retries)).toBeGreaterThanOrEqual(1);
    // the user still sees the app, not the "not authorized" screen
    await expect(page.locator('[data-testid="main"]')).toBeVisible();
  });

  test('custom food with exact macros is not "est"; the checkbox opts in', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => window.GabesKitchen.setTab('library'));
    await page.click('[data-action="new-food"]');
    await page.fill('#f-name', 'Kirkland chicken bake');
    await page.fill('#f-kcal', '480');
    await page.fill('#f-protein', '35');
    await page.fill('#f-carbs', '40');
    await page.fill('#f-fat', '18');
    await page.fill('#f-fiber', '2');
    await expect(page.locator('[data-testid="food-estimated"]')).not.toBeChecked();
    await page.click('form[data-action="save-food"] button[type="submit"]');
    const food = await page.evaluate(() => Object.values(window.GabesKitchen.getState().foods).find((f) => f.name === 'Kirkland chicken bake'));
    expect(food.estimated).toBe(false);
    await page.evaluate(() => window.GabesKitchen.setTab('library'));
    await expect(page.locator(`.food-card[data-food-id="${food.id}"] .est`)).toHaveCount(0);
    await page.click(`.food-card[data-food-id="${food.id}"] [data-action="edit-food"]`);
    await page.check('[data-testid="food-estimated"]');
    await page.click('form[data-action="save-food"] button[type="submit"]');
    expect(await page.evaluate((id) => window.GabesKitchen.getState().foods[id].estimated, food.id)).toBe(true);
    await expect(page.locator(`.food-card[data-food-id="${food.id}"] .est`)).toHaveCount(1);
  });

  test('old custom foods wrongly saved as est are cleared; scanned/seed estimates stay', async ({ page }) => {
    await setup(page, () => {
      const s = window.GabesKitchen.getState();
      s.foods.c1 = { id: 'c1', name: 'Old custom', kcal: 100, protein: 10, carbs: 1, fat: 1, fiber: 0, category: 'snack', estimated: true, origin: 'user' };
      s.foods.c2 = { id: 'c2', name: 'Manual barcode', kcal: 100, protein: 10, carbs: 1, fat: 1, fiber: 0, category: 'snack', estimated: true, origin: 'user', barcode: '123', source: 'Barcode (manual entry)' };
      s.foods.c3 = { id: 'c3', name: 'Marked estimate', kcal: 100, protein: 10, carbs: 1, fat: 1, fiber: 0, category: 'snack', estimated: true, origin: 'user', estimateUserSet: true };
      window.GabesKitchen.__sync.fixCustomEstimates();
    });
    const f = await page.evaluate(() => window.GabesKitchen.getState().foods);
    expect(f.c1.estimated).toBe(false);
    expect(f.c2.estimated).toBe(true);
    expect(f.c3.estimated).toBe(true);
  });

  test('custom food form: toggling "Also add" and background updates keep the typed name', async ({ page }) => {
    await setup(page, () => window.GabesKitchen.__sync.listen('days', 'daysRef', false, () => {}));
    await page.click('[data-testid="add-food-btn"]');
    await page.click('[data-action="new-food"]');
    await page.fill('#f-name', 'Homemade chili');
    await page.fill('#f-kcal', '420');
    await page.uncheck('input[name="addToday"]');
    await expect(page.locator('#f-name')).toHaveValue('Homemade chili');
    // a Firestore data snapshot re-renders in the background
    await sync(page, () => window.__fb.listeners.daysRef({ metadata: { fromCache: false, hasPendingWrites: false }, docChanges: () => [{}], forEach: () => {} }));
    await expect(page.locator('#f-name')).toHaveValue('Homemade chili');
    await expect(page.locator('#f-kcal')).toHaveValue('420');
    await expect(page.locator('input[name="addToday"]')).not.toBeChecked();
    await page.click('form[data-action="save-food"] button[type="submit"]');
    const saved = await page.evaluate(() => Object.values(window.GabesKitchen.getState().foods).find((f) => f.name === 'Homemade chili'));
    expect(saved).toBeTruthy();
    expect(await page.evaluate(({ DAY }) => (window.GabesKitchen.getState().days[DAY] || []).length, { DAY })).toBe(0);
  });

  test('a validation toast does not wipe the quick add form', async ({ page }) => {
    await setup(page);
    await page.click('[data-testid="add-food-btn"]');
    await page.click('[data-testid="quick-add-btn"]');
    await page.fill('[data-testid="quick-name"]', 'Bar');
    await page.fill('[data-testid="quick-kcal"]', '200');
    await page.evaluate(() => { const f = document.querySelector('[data-testid="quick-add-form"]'); f.querySelector('[name="protein"]').removeAttribute('required'); f.requestSubmit(); });
    await expect(page.locator('[data-testid="toast"]')).toContainText('required');
    await expect(page.locator('[data-testid="quick-name"]')).toHaveValue('Bar');
    await expect(page.locator('[data-testid="quick-kcal"]')).toHaveValue('200');
  });

  test('search: & equals and, punctuation ignored, all words must match', async ({ page }) => {
    await setup(page, () => {
      const s = window.GabesKitchen.getState();
      const mk = (id, name, notes) => ({ id, name, kcal: 300, protein: 10, carbs: 30, fat: 10, fiber: 2, category: 'snack', servingLabel: '1 serving', notes: notes || '' });
      s.foods = {
        mac: mk('mac', 'Mac & Cheese'),
        chick: mk('chick', 'Chick-n-Strips', 'Good with mac & cheese'),
        salad: mk('salad', 'Macaroni salad'),
        pbj: mk('pbj', "Smucker's PB and J")
      };
      window.GabesKitchen.setTab('library');
    });
    const results = async (q) => {
      await page.fill('[data-testid="library-search"]', q);
      await page.waitForTimeout(220);
      return page.$$eval('[data-testid="library-results"] .food-card', (els) => els.map((e) => e.getAttribute('data-food-id')).sort());
    };
    expect(await results('mac & cheese')).toEqual(['mac']);
    expect(await results('Mac and Cheese')).toEqual(['mac']);
    expect(await results('mac n cheese')).toEqual(['mac']);
    expect(await results('cheese mac')).toEqual(['mac']);
    expect(await results('chick n strips')).toEqual(['chick']);
    expect(await results('chick-n')).toEqual(['chick']);
    expect(await results('mac')).toEqual(['mac', 'salad']);
    expect(await results('pb & j')).toEqual(['pbj']);
    expect(await results('smuckers')).toEqual(['pbj']);
    expect(await results('mac cheese salad')).toEqual([]);
  });

  test('meal override in the edit sheet; Auto goes back to the time window', async ({ page }) => {
    await setup(page, ({ DAY, t }) => {
      const s = window.GabesKitchen.getState();
      s.days[DAY] = [{ id: 'x', name: 'Tacos', qty: 1, kcal: 500, protein: 30, carbs: 40, fat: 20, fiber: 5, category: 'recipe', times: [t] }];
      window.GabesKitchen.render();
    }, { DAY, t: pt(16, 0) });
    await expect(page.locator('[data-testid="meal-lunch"]')).toContainText('Tacos');
    await page.click('.log-row .log-meta');
    await expect(page.locator('[data-testid="entry-meal"] option').first()).toHaveText('Auto by time (Lunch)');
    await page.selectOption('[data-testid="entry-meal"]', 'dinner');
    await page.click('[data-testid="entry-update"]');
    expect((await page.evaluate(({ DAY }) => window.GabesKitchen.getState().days[DAY][0], { DAY })).meal).toBe('dinner');
    await expect(page.locator('[data-testid="meal-dinner"]')).toContainText('Tacos');
    await expect(page.locator('[data-testid="meal-lunch"]')).toHaveCount(0);
    await page.click('.log-row .log-meta');
    await expect(page.locator('[data-testid="entry-meal"]')).toHaveValue('dinner');
    await page.selectOption('[data-testid="entry-meal"]', '');
    await page.click('[data-testid="entry-update"]');
    expect((await page.evaluate(({ DAY }) => window.GabesKitchen.getState().days[DAY][0], { DAY })).meal).toBeUndefined();
    await expect(page.locator('[data-testid="meal-lunch"]')).toContainText('Tacos');
  });
});
