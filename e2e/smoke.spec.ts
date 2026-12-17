import { test, expect, Page } from '@playwright/test';

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  return errors;
}
const nav = (page: Page, label: string) => page.getByRole('navigation').getByRole('button', { name: label }).click();

test('every screen renders without runtime errors', async ({ page }, info) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await expect(page.getByText('RangeLab NLHE').first()).toBeAttached();
  for (const s of ['Dashboard', 'Range library', 'Equity calculator', 'Opponent profiles', 'Flop study', 'Training', 'Solver imports', 'Settings']) {
    await nav(page, s);
    await page.waitForTimeout(250);
    await page.screenshot({ path: `test-results/shots/${info.project.name}-${s.replace(/\s+/g, '-')}.png`, fullPage: true });
  }
  expect(errors).toEqual([]);
});

test('demo hand opens in workspace with timeline and matrix', async ({ page }, info) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.getByText('DEMO').first().waitFor();
  await page.locator('a', { hasText: /demo/i }).first().click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `test-results/shots/${info.project.name}-workspace.png`, fullPage: true });
  await expect(page.locator('.matrix').first()).toBeAttached();
  // step back and forward through the hand
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('End');
  expect(errors).toEqual([]);
});
