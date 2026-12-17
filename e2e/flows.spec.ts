import { test, expect, Page } from '@playwright/test';

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  return errors;
}
const nav = (page: Page, label: string) => page.getByRole('navigation').getByRole('button', { name: label }).click();

test('equity calculator computes AA vs KK', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Equity calculator');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: `test-results/shots/${test.info().project.name}-equity-result.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test('training: every exercise type can be answered', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Training');
  await page.getByRole('button', { name: 'Start' }).click();
  for (let i = 0; i < 12; i++) {
    const ex = page.getByTestId('exercise');
    await ex.waitFor();
    const input = ex.locator('input[placeholder="Your answer"]');
    if (await input.count()) await input.fill('5');
    else if (await ex.locator('.matrix').count()) await ex.locator('.cell').first().click();
    else await ex.locator('.row.wrap button').first().click();
    await ex.getByRole('button', { name: 'Submit' }).click();
    await expect(ex.locator('.notice')).toBeVisible();
    await page.getByRole('button', { name: 'Next exercise' }).click();
  }
  await page.getByRole('button', { name: 'Progress' }).click();
  await page.screenshot({ path: `test-results/shots/${test.info().project.name}-training-progress.png`, fullPage: true });
  expect(errors).toEqual([]);
});

test('workspace tools tabs render and equity runs', async ({ page, isMobile }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.locator('a', { hasText: /demo/i }).first().click();
  await page.locator('.matrix').first().waitFor({ state: 'attached' });
  if (isMobile) await page.locator('.ws-mobile-tabs').getByRole('button', { name: 'Tools' }).click();
  for (const t of ['Filters', 'Buckets', 'Blockers', 'River', 'Action model', 'Compare', 'Equity']) {
    await page.locator('.tabs').getByRole('button', { name: t, exact: true }).click();
    await page.waitForTimeout(200);
  }
  await page.locator('.tabs ~ *').getByRole('button', { name: 'Calculate' }).first().click();
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `test-results/shots/${test.info().project.name}-ws-equity.png`, fullPage: true });
  if (isMobile) {
    for (const t of ['Matrix', 'Inspector', 'Timeline', 'Setup', 'Board & actions']) {
      await page.locator('.ws-mobile-tabs').getByRole('button', { name: t }).click();
      await page.waitForTimeout(150);
      await page.screenshot({ path: `test-results/shots/mobile-ws-${t.replace(/\W+/g, '')}.png`, fullPage: true });
    }
  }
  expect(errors).toEqual([]);
});

test('hand building: new hand, actions, flop, undo, persistence across reload', async ({ page, isMobile }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const board = page.locator('[data-mpanel~="board"]').first();
  await board.getByText('BTN (hero) to act').waitFor();
  await board.getByRole('button', { name: /^3x/ }).click();
  await board.getByText('BB to act').waitFor(); // SB is not in the hand, so it is auto-folded
  await board.getByRole('button', { name: /^Call/ }).click();
  await board.getByRole('button', { name: 'Deal flop' }).click();
  await page.locator('.modal input').fill('Ks8s4d');
  await page.locator('.modal').getByRole('button', { name: 'Use text' }).click();
  const done = page.locator('.modal').getByRole('button', { name: 'Done' });
  if (await done.count()) await done.click();
  await board.getByText('BB to act').waitFor();
  await board.getByRole('button', { name: 'Check', exact: true }).click();
  await board.getByRole('button', { name: /^33%/ }).click();
  await board.getByRole('button', { name: /^Call/ }).click();
  await page.screenshot({ path: `test-results/shots/${test.info().project.name}-built-hand.png`, fullPage: true });
  // undo the last call, redo it
  await page.getByRole('button', { name: /Undo/ }).click();
  await board.getByText('BB to act').waitFor();
  await page.getByRole('button', { name: /Redo/ }).click();
  await board.getByRole('button', { name: 'Deal turn' }).waitFor();
  await page.waitForTimeout(600); // autosave debounce
  await page.reload();
  await page.locator('[data-mpanel~="board"]').first().getByRole('button', { name: 'Deal turn' }).waitFor();
  if (isMobile) await page.locator('.ws-mobile-tabs').getByRole('button', { name: 'Timeline' }).click();
  expect(errors).toEqual([]);
});

test('in-page dialogs replace native confirm/prompt and file downloads', async ({ page }) => {
  const errors = trackErrors(page);
  let nativeDialog = false;
  page.on('dialog', (d) => { nativeDialog = true; void d.dismiss(); });
  await page.goto('/');
  await nav(page, 'Dashboard');
  // export shows a copyable dialog
  await page.getByRole('button', { name: 'Export', exact: true }).first().click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.locator('textarea')).toHaveValue(/schemaVersion/);
  await dlg.getByRole('button', { name: 'Close' }).click();
  // delete asks in-page; cancel keeps the hand
  const rows = page.locator('table.t tbody tr');
  const before = await rows.count();
  await page.getByRole('button', { name: 'Delete', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(rows).toHaveCount(before);
  await page.getByRole('button', { name: 'Delete', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
  await expect(rows).toHaveCount(before - 1);
  expect(nativeDialog).toBe(false);
  expect(errors).toEqual([]);
});
