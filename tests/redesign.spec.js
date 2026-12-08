const { test, expect } = require('@playwright/test');

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

async function setup(page) {
  await page.goto('/');
  await page.waitForFunction(() => window.GabesKitchen && window.GabesKitchen.isReady());
  await page.evaluate(() => {
    const GK = window.GabesKitchen;
    GK.__mockSignIn();
    const s = GK.getState();
    s.foods.longname = {
      id: 'longname', name: 'Very long food name that keeps going', category: 'recipe', kcal: 400, protein: 30, carbs: 40, fat: 10, fiber: 2,
      servingLabel: '8 oz cooked chicken thighs + 5 oz (1 cup) cooked basmati rice stored separately'
    };
    GK.setTab('library');
  });
}

test.describe('Redesign on a phone', () => {
  test('no tab or sheet scrolls sideways, and every Add button is on screen', async ({ page }) => {
    await setup(page);
    for (const tab of ['today', 'week', 'pantry', 'library', 'settings']) {
      await page.evaluate((t) => window.GabesKitchen.setTab(t), tab);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(over, tab).toBeLessThanOrEqual(0);
    }
    await page.evaluate(() => window.GabesKitchen.setTab('library'));
    const box = await page.locator('[data-testid="add-longname"]').boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.width).toBeGreaterThanOrEqual(44);
  });

  test('food detail shows unknown macros as ?, not 0', async ({ page }) => {
    await setup(page);
    await page.locator('.food-card[data-food-id="snack-uncrustable"] h4').click();
    await expect(page.locator('[data-testid="detail-macros"]')).toContainText('?carbs');
    await expect(page.locator('[data-testid="detail-macros"]')).toContainText('?fat');
    // the page behind an open sheet doesn't scroll
    expect(await page.evaluate(() => document.body.classList.contains('modal-open'))).toBe(true);
    await page.click('[data-action="close-modal"][aria-label="Close"]');
    expect(await page.evaluate(() => document.body.classList.contains('modal-open'))).toBe(false);
  });

  test('the ⋯ menu sits above the tab bar and rings on phone, iPad, and desktop', async ({ page }) => {
    await setup(page);
    for (const [w, h] of [[390, 844], [820, 1180], [1180, 820], [1440, 900]]) {
      await page.setViewportSize({ width: w, height: h });
      const blocked = await page.evaluate(() => {
        const GK = window.GabesKitchen;
        GK.setTab('today');
        GK.getUI().menu = true;
        GK.render();
        const menu = document.querySelector('.menu');
        let n = 0;
        menu.querySelectorAll('button').forEach((btn) => {
          const r = btn.getBoundingClientRect();
          for (const fx of [0.15, 0.5, 0.85]) for (const fy of [0.25, 0.75]) {
            const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
            if (!hit || !menu.contains(hit)) n++;
          }
        });
        GK.getUI().menu = false;
        GK.render();
        return n;
      });
      expect(blocked, `${w}x${h}`).toBe(0);
    }
  });

  test('long sync labels never overlap the title in the header', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => window.GabesKitchen.setTab('today'));
    const states = [['is-synced', 'Synced'], ['is-syncing', 'Connecting…'], ['is-offline', 'Sync delayed, retrying'], ['is-error', 'Sync error · retry']];
    for (const [cls, text] of states) {
      const r = await page.evaluate(([cls, text]) => {
        const el = document.querySelector('[data-testid="save-indicator"]');
        el.className = 'save-indicator ' + cls;
        el.textContent = text;
        const h1 = document.querySelector('.brand h1').getBoundingClientRect();
        const ind = el.getBoundingClientRect();
        return { overlap: h1.width > 0 && h1.right > ind.left, textKept: el.textContent === text };
      }, [cls, text]);
      expect(r.overlap, text).toBe(false);
      expect(r.textKept, text).toBe(true);
    }
  });
});
