const { test, expect } = require('@playwright/test');

const DAY = '2026-03-10';
const YESTERDAY = '2026-03-09';

async function setup(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.waitForFunction(() => window.GabesKitchen && window.GabesKitchen.isReady());
  await page.evaluate(({ DAY, YESTERDAY }) => {
    const GK = window.GabesKitchen;
    GK.__mockSignIn();
    const s = GK.getState();
    s.foods.cookie = { id: 'cookie', name: 'Cookie', kcal: 150, protein: 2, carbs: 25, fat: 7, fiber: 1, category: 'snack', servingLabel: '1 cookie', treat: true };
    s.days[DAY] = [
      { id: 'e1', foodId: 'cookie', name: 'Cookie', qty: 1, kcal: 150, protein: 2, carbs: 25, fat: 7, fiber: 1, category: 'snack', treat: true, times: [Date.now()] }
    ];
    s.days[YESTERDAY] = [
      { id: 'y1', foodId: 'cookie', name: 'Cookie', qty: 2, kcal: 150, protein: 2, carbs: 25, fat: 7, fiber: 1, category: 'snack', treat: true, times: [Date.now()] },
      { id: 'y2', name: 'Apple', qty: 1, kcal: 95, protein: 0, carbs: 25, fat: 0, fiber: 4, category: 'snack', times: [Date.now()] }
    ];
    GK.setDate(DAY);
    GK.setTab('today');
  }, { DAY, YESTERDAY });
}

const entries = (page, date) => page.evaluate((d) => window.GabesKitchen.getState().days[d] || [], date);

test.describe('Phase 3 UI', () => {
  test('stepper changes quantity by 0.5 and does not open edit', async ({ page }) => {
    await setup(page);
    await page.click('[data-testid="inc-e1"]');
    await expect(page.locator('[data-testid="qty-e1"]')).toHaveText('1.5');
    await page.click('[data-testid="dec-e1"]');
    await expect(page.locator('[data-testid="qty-e1"]')).toHaveText('1');
    await expect(page.locator('form[data-action="save-entry"]')).toHaveCount(0);
    const box = await page.locator('[data-testid="inc-e1"]').boundingBox();
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  });

  test('tapping a log row opens the edit sheet', async ({ page }) => {
    await setup(page);
    await page.click('.log-row .log-meta');
    await expect(page.locator('form[data-action="save-entry"]')).toBeVisible();
  });

  test('swipe left deletes the row and Undo restores it', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
      const row = document.querySelector('.log-row');
      const r = row.getBoundingClientRect();
      const y = r.top + r.height / 2;
      const mk = (x) => new Touch({ identifier: 1, target: row, clientX: x, clientY: y });
      row.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [mk(300)] }));
      row.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, touches: [mk(250)] }));
      row.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, touches: [mk(200)] }));
      row.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [] }));
    });
    await expect(page.locator('[data-testid="toast-undo"]')).toBeVisible();
    expect(await entries(page, DAY)).toHaveLength(0);
    await page.click('[data-testid="toast-undo"]');
    const restored = await entries(page, DAY);
    expect(restored).toHaveLength(1);
    expect(restored[0].id).toBe('e1');
  });

  test('Remove in the edit sheet offers Undo', async ({ page }) => {
    await setup(page);
    await page.click('.log-row .log-meta');
    await page.click('form[data-action="save-entry"] [data-action="remove-entry"]');
    expect(await entries(page, DAY)).toHaveLength(0);
    await page.click('[data-testid="toast-undo"]');
    expect(await entries(page, DAY)).toHaveLength(1);
  });

  test('tapping a food card does not log it; only Add does', async ({ page }) => {
    await setup(page);
    await page.click('[data-testid="add-food-btn"]');
    const total = async () => (await entries(page, DAY)).reduce((n, e) => n + e.qty, 0);
    await page.locator('.sheet .food-card[data-food-id="cookie"] h4').click();
    expect(await total()).toBe(1);
    await expect(page.locator('.sheet h3')).toContainText('Cookie');
    await page.click('[data-action="close-modal"][aria-label="Close"]');
    await page.click('[data-testid="add-food-btn"]');
    await page.click('.sheet [data-testid="add-cookie"]');
    expect(await total()).toBe(2);
  });

  test('Repeat yesterday copies the previous day', async ({ page }) => {
    await setup(page);
    await page.click('[data-testid="add-food-btn"]');
    await page.click('[data-testid="repeat-yesterday"]');
    const list = await entries(page, DAY);
    expect(list.map((e) => [e.name, e.qty])).toEqual([['Cookie', 3], ['Apple', 1]]);
    expect(list[1].id).not.toBe('y2');
    expect(await entries(page, YESTERDAY)).toHaveLength(2);
  });

  test('treat rows get a red edge, not a red card', async ({ page }) => {
    await setup(page);
    const styles = await page.evaluate(() => {
      const row = document.querySelector('.log-row.treat');
      const cs = getComputedStyle(row);
      const surface = getComputedStyle(document.documentElement).getPropertyValue('--surface').trim();
      const probe = document.createElement('div');
      probe.style.backgroundColor = 'var(--surface)';
      document.body.appendChild(probe);
      const surfaceRgb = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return { bg: cs.backgroundColor, edge: cs.borderLeftWidth, surface: surfaceRgb };
    });
    expect(styles.edge).toBe('4px');
    expect(styles.bg).toBe(styles.surface);
  });

  test('header no longer says Charlie\'s food log', async ({ page }) => {
    await setup(page);
    await expect(page.locator('.header')).not.toContainText("Charlie's food log");
  });
});
