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

test('random flop, turn and river: workspace, equity calculator, flop study', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  // workspace: new hand, open + call, then random flop / turn / river with checks in between
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const board = page.locator('[data-mpanel~="board"]').first();
  await board.getByRole('button', { name: /^3x/ }).click();
  await board.getByRole('button', { name: /^Call/ }).click();
  await board.getByRole('button', { name: 'Random flop', exact: true }).click();
  await board.getByText('BB to act').waitFor();
  expect(await board.locator('.pcard.big:not(.empty)').count()).toBe(3);
  // turn die while flop betting is open: confirm adding the checks, then the turn is dealt
  await board.getByRole('button', { name: 'Random turn', exact: true }).click();
  await page.getByRole('button', { name: 'Add and deal' }).click();
  await expect(board.locator('.pcard.big:not(.empty)')).toHaveCount(4);
  // "+" on the river slot while turn betting is open: confirm, then pick a card
  await board.locator('.pcard.big.empty').first().click();
  await page.getByRole('button', { name: 'Add and deal' }).click();
  await page.locator('.modal').getByRole('button', { name: 'Random card' }).click();
  const dealt = await board.locator('.pcard.big:not(.empty)').count();
  expect(dealt).toBe(5);
  // change a dealt card by hand: click the turn, the picker crosses out cards in use, pick a free one
  const cardTitles = () => board.locator('.pcard.big:not(.empty)').evaluateAll((els) => els.map((e) => e.textContent));
  const before = await cardTitles();
  await board.locator('.pcard.big:not(.empty)').nth(3).click();
  const picker = page.locator('.modal');
  await expect(picker.locator('.picker button:disabled')).toHaveCount(5);
  const free = picker.locator('.picker button:not(:disabled)').first();
  const freeName = (await free.innerText()).trim();
  await free.click();
  await expect(board.locator('.pcard.big:not(.empty)').nth(3)).toHaveText(freeName);
  // ↻ swaps one card for a random free one; the other cards stay
  await board.getByRole('button', { name: 'Swap board card 5 for a random card' }).click();
  const after = await cardTitles();
  expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
  expect(new Set(after).size).toBe(5);
  await page.screenshot({ path: `test-results/shots/${test.info().project.name}-random-ws.png`, fullPage: true });

  // equity calculator: random flop, + turn, + river; hero's AsQc never on the board
  await nav(page, 'Equity calculator');
  await page.getByRole('button', { name: 'Random flop' }).click();
  await page.getByRole('button', { name: 'Random turn' }).click();
  await page.getByRole('button', { name: 'Random river' }).click();
  const titles = await page.locator('.pcard.sm:not(.empty)').evaluateAll((els) => els.map((e) => e.getAttribute('title')));
  expect(titles.length).toBeGreaterThanOrEqual(5);
  expect(titles).not.toContain('As');
  expect(titles).not.toContain('Qc');
  await page.getByRole('button', { name: 'Calculate' }).click();
  await page.waitForTimeout(1500);

  // flop study: monotone filter → the random flop is monotone; random turn and river get classified
  await nav(page, 'Flop study');
  await page.locator('select').nth(2).selectOption('monotone');
  await page.getByRole('button', { name: 'Random flop' }).click();
  const head = await page.locator('.panel h3 span.muted.small').first().innerText();
  expect(new Set(head.replace(/[^shdc]/g, '').split('')).size).toBe(1);
  await page.getByRole('button', { name: 'Random turn' }).click();
  await page.getByRole('button', { name: 'Random river' }).click();
  await expect(page.getByText(/^River /)).toBeVisible();
  await page.screenshot({ path: `test-results/shots/${test.info().project.name}-random-flopstudy.png`, fullPage: true });
  await page.getByRole('button', { name: /Open as BTN vs BB hand/ }).click();
  await page.locator('[data-mpanel~="board"]').first().locator('.pcard.big:not(.empty)').nth(4).waitFor();
  expect(errors).toEqual([]);
});

test('matrix cell pop-up shows the combos, with prev/next', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const tab = page.locator('.ws-mobile-tabs').getByRole('button', { name: /Matrix/ });
  if (await tab.isVisible()) await tab.click();
  await page.locator('.matrix .cell[data-cls="0"]').first().click();
  const pop = page.getByRole('dialog', { name: 'AA combos' });
  await expect(pop).toBeVisible();
  await expect(pop.locator('.combo-tile')).toHaveCount(6);
  await pop.getByRole('button', { name: 'Next cell' }).click();
  await expect(page.getByRole('dialog', { name: 'AKs combos' }).locator('.combo-tile')).toHaveCount(4);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('dialog', { name: 'AQs combos' })).toBeVisible();
  await page.screenshot({ path: `test-results/shots/${test.info().project.name}-combo-popup.png` });
  await page.keyboard.press('Escape');
  await expect(page.locator('.modal-back')).toHaveCount(0);

  // after an open, a call and a random flop: the pop-up shows the flop, Flop Drill sub-buckets and the range history
  const btab = page.locator('.ws-mobile-tabs').getByRole('button', { name: /Board/ });
  if (await btab.isVisible()) await btab.click();
  const board = page.locator('[data-mpanel~="board"]').first();
  await board.getByRole('button', { name: /^3x/ }).click();
  await board.getByRole('button', { name: /^Call/ }).click();
  await board.getByRole('button', { name: 'Random flop', exact: true }).click();
  await board.getByText('BB to act').waitFor();
  if (await tab.isVisible()) await tab.click();
  await page.locator('.matrix .cell[data-cls="14"]').first().click();
  const pop2 = page.locator('.modal');
  await expect(pop2.getByLabel('Board').locator('.pcard')).toHaveCount(3);
  expect(await pop2.locator('.drill-sub').count()).toBeGreaterThan(0);
  await expect(pop2.getByText('Flop Drill sub-buckets', { exact: true })).toBeVisible();
  const rows = pop2.locator('.hist-row');
  expect(await rows.count()).toBeGreaterThanOrEqual(3);
  await expect(rows.last()).toHaveClass(/cur/);
  await rows.first().click();
  await expect(rows.first()).toHaveClass(/cur/);
  await expect(pop2.getByLabel('Board')).toHaveCount(0);
  await page.screenshot({ path: `test-results/shots/${test.info().project.name}-combo-popup-history.png` });
  await rows.last().click();
  await expect(pop2.getByLabel('Board').locator('.pcard')).toHaveCount(3);
  await page.screenshot({ path: `test-results/shots/${test.info().project.name}-combo-popup-flop.png` });
  expect(errors).toEqual([]);
});

test('edit a seat range in the matrix, then colour a bucket / sub-bucket from the Buckets tab', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const mtab = page.locator('.ws-mobile-tabs').getByRole('button', { name: /^Matrix/ });
  const mobile = await mtab.isVisible();
  if (mobile) await mtab.click();
  const mp = page.locator('[data-mpanel~="matrix"]').first();
  // every in-hand seat has a tab; edit the BB range
  await mp.getByRole('button', { name: /^BB/ }).first().click();
  await mp.getByRole('button', { name: 'Edit BB range' }).click();
  await mp.getByRole('button', { name: 'Clear', exact: true }).click();
  await mp.getByLabel('Range notation').fill('QQ+,AKs,JTs');
  await mp.getByRole('button', { name: 'Set as starting range' }).click();
  await expect(mp.locator('.stat').first()).toContainText('26');
  // paint: clicking AA (in range) erases it in the editor
  await mp.getByRole('button', { name: 'Edit BB range' }).click();
  await mp.locator('.matrix .cell[data-cls="0"]').click();
  await mp.getByRole('button', { name: 'Set as starting range' }).click();
  await expect(mp.locator('.stat').first()).toContainText('20');

  // open, call, flop
  if (mobile) await page.locator('.ws-mobile-tabs').getByRole('button', { name: /^Board/ }).click();
  const board = page.locator('[data-mpanel~="board"]').first();
  await board.getByRole('button', { name: /^3x/ }).click();
  await board.getByRole('button', { name: /^Call/ }).click();
  await board.getByRole('button', { name: 'Random flop', exact: true }).click();
  await board.getByText('BB to act').waitFor();

  // Buckets tab: click the first drill parent row that has combos
  if (mobile) await page.locator('.ws-mobile-tabs').getByRole('button', { name: /^Tools/ }).click();
  await page.getByRole('button', { name: 'Buckets', exact: true }).first().click();
  const drillRows = page.locator('details:has-text("Flop Drill buckets") tr.clickable:not(.sub)');
  const n = await drillRows.count();
  let clicked = false;
  for (let i = 0; i < n && !clicked; i++) {
    const raw = await drillRows.nth(i).locator('td').nth(2).innerText();
    if (raw.trim() !== '0') { await drillRows.nth(i).click(); clicked = true; }
  }
  expect(clicked).toBe(true);
  // a sub-bucket row too (shift adds it)
  const sub = page.locator('details:has-text("Flop Drill buckets") tr.clickable.sub').first();
  await sub.click({ modifiers: ['Shift'] });
  // totals, subtotals, select-all / deselect-all
  expect(await page.locator('tr.tot').count()).toBeGreaterThanOrEqual(2);
  expect(await page.locator('tr.subtot').count()).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Select all sub-buckets' }).first().click();
  const sel = page.locator('.sel-sum').first();
  await expect(sel).toContainText('Selected');
  const nSel = await page.locator('details:has-text("Flop Drill buckets") tr.sub.hl-on').count();
  expect(nSel).toBe(await page.locator('details:has-text("Flop Drill buckets")').first().locator('tr.sub').count());
  await page.getByRole('button', { name: 'Deselect all', exact: true }).first().click();
  await expect(page.locator('.sel-sum')).toHaveCount(0);
  await page.getByRole('button', { name: 'Select all buckets' }).nth(1).click();
  expect(await page.locator('details:has-text("Flop Drill buckets") tr.clickable:not(.sub).hl-on').count()).toBe(6);
  await page.getByRole('button', { name: 'Deselect all', exact: true }).first().click();
  await page.locator('details:has-text("Flop Drill buckets") tr.clickable:not(.sub)').nth(0).locator('input[type=checkbox]').check();
  await page.locator('details:has-text("Flop Drill buckets") tr.clickable.sub').first().locator('input[type=checkbox]').check();
  if (mobile) await mtab.click();
  await expect(mp.getByRole('button', { name: 'Clear highlight' })).toBeVisible();
  await expect(mp.locator('.hl-chip', { hasText: 'Total' })).toBeVisible();
  expect(await mp.locator('.matrix .cell.matched').count()).toBeGreaterThan(0);
  // only combos in the seat's range are coloured: every highlighted cell has a weight > 0
  expect(await mp.locator('.matrix .cell.matched[data-avail="0"]').count()).toBe(0);
  expect(await mp.locator('.matrix .cell.hl-off').count()).toBeGreaterThan(100);
  await page.screenshot({ path: `test-results/shots/${test.info().project.name}-highlight.png`, fullPage: !mobile });
  await mp.getByRole('button', { name: 'Clear highlight' }).click();
  await expect(mp.locator('.matrix .cell.hl-off')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('matrix cells show available/total combos live; equity and blockers colour modes work', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const mtab = page.locator('.ws-mobile-tabs').getByRole('button', { name: /^Matrix/ });
  const btab = page.locator('.ws-mobile-tabs').getByRole('button', { name: /^Board/ });
  const mobile = await mtab.isVisible();
  const mp = page.locator('[data-mpanel~="matrix"]').first();
  const board = page.locator('[data-mpanel~="board"]').first();
  if (mobile) await mtab.click();
  await mp.getByRole('button', { name: /^BB/ }).first().click();
  const aa = mp.locator('.matrix .cell[data-cls="0"]');
  await expect(aa.locator('.cnt')).toHaveText('6/6');
  // open, call, then pick the flop As Kd 7c by hand
  if (mobile) await btab.click();
  await board.getByRole('button', { name: /^3x/ }).click();
  await board.getByRole('button', { name: /^Call/ }).click();
  await board.locator('.pcard.big.empty').first().click();
  const picker = page.locator('.modal');
  for (const c of ['As', 'Kd', '7c']) await picker.getByRole('button', { name: c, exact: true }).click();
  await board.getByText('BB to act').waitFor();
  if (mobile) await mtab.click();
  // the ace on the board removes 3 of the 6 AA combos
  await expect(aa.locator('.cnt')).toHaveText('3/6');
  await expect(mp.locator('.matrix .cell[data-cls="1"] .cnt')).toHaveText(/^[0-3]\/4$/); // AKs: As and Kd block 2
  // equity mode computes by itself
  await mp.getByLabel('Color mode', { exact: true }).selectOption('equity');
  await expect(mp.getByText(/Equity of each combo/)).toBeVisible({ timeout: 30000 });
  expect(await mp.locator('.matrix .cell .w', { hasText: '%' }).count()).toBeGreaterThan(10);
  await page.screenshot({ path: `test-results/shots/${test.info().project.name}-equity-mode.png`, fullPage: !mobile });
  // blockers mode explains itself
  await mp.getByLabel('Color mode', { exact: true }).selectOption('blockers');
  await expect(mp.getByText(/Grey hatching/)).toBeVisible();
  await mp.getByLabel('Color mode', { exact: true }).selectOption('action');
  await expect(mp.getByText(/has not acted yet|how likely each combo/)).toBeVisible();
  await mp.getByLabel('Color mode', { exact: true }).selectOption('weight');
  // Blockers tab works without hero cards: pick two cards to analyse
  if (mobile) await page.locator('.ws-mobile-tabs').getByRole('button', { name: /^Tools/ }).click();
  const tools = page.locator('[data-mpanel~="tools"]').first();
  await tools.getByRole('button', { name: 'Blockers', exact: true }).click();
  await tools.getByRole('button', { name: 'Choose 2 cards' }).click();
  await page.locator('.modal').getByRole('button', { name: 'Random 2 cards' }).click();
  await expect(tools.getByText('Blocked by these cards')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the matrix tab follows the player to act', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const mtab = page.locator('.ws-mobile-tabs').getByRole('button', { name: /^Matrix/ });
  const btab = page.locator('.ws-mobile-tabs').getByRole('button', { name: /^Board/ });
  const mobile = await mtab.isVisible();
  const mp = page.locator('[data-mpanel~="matrix"]').first();
  const board = page.locator('[data-mpanel~="board"]').first();
  const active = async () => { if (mobile) await mtab.click(); const t = (await mp.locator('.tabs button.active').first().innerText()).replace('▶', '').trim(); if (mobile) await btab.click(); return t; };
  expect(await active()).toMatch(/^BTN/); // BTN opens first (blinds aside)
  await expect(mp.locator('.tabs button.to-act')).toContainText('BTN');
  await board.getByRole('button', { name: /^3x/ }).click();
  expect(await active()).toMatch(/^BB/);
  await board.getByRole('button', { name: /^Call/ }).click();
  await board.getByRole('button', { name: 'Random flop', exact: true }).click();
  await board.getByText('BB to act').waitFor();
  expect(await active()).toMatch(/^BB/);
  await board.getByRole('button', { name: 'Check', exact: true }).click();
  expect(await active()).toMatch(/^BTN/);
  // stepping back in the timeline follows too
  await page.keyboard.press('ArrowLeft');
  expect(await active()).toMatch(/^BB/);
  expect(errors).toEqual([]);
});

test('dealing a street again after stepping back replaces it instead of adding a second one', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const board = page.locator('[data-mpanel~="board"]').first();
  const cards = () => board.locator('.pcard.big:not(.empty)').evaluateAll((els) => els.map((e) => e.textContent));
  await board.getByRole('button', { name: /^3x/ }).click();
  await board.getByRole('button', { name: /^Call/ }).click();
  await board.getByRole('button', { name: 'Random flop', exact: true }).click();
  await board.getByText('BB to act').waitFor();
  await board.getByRole('button', { name: 'Check', exact: true }).click();
  await board.getByText(/^BTN.*to act$/).waitFor();
  // step back to before the flop (after BB's call), then roll the flop die again
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(board.locator('.pcard.big:not(.empty)')).toHaveCount(0);
  await board.getByRole('button', { name: 'Random flop', exact: true }).click();
  await expect(page.locator('.modal')).toContainText('already has the flop');
  await page.getByRole('button', { name: 'Replace', exact: true }).click();
  // the new flop is shown, there is still one flop, and BB's check after it is kept
  await expect(board.locator('.pcard.big:not(.empty)')).toHaveCount(3);
  await board.getByText('BB to act').waitFor();
  await page.keyboard.press('ArrowRight');
  await board.getByText(/^BTN.*to act$/).waitFor();
  await expect(page.getByText(/Duplicate card/)).toHaveCount(0);
  // the same with "+": pick the flop by hand from the picker, which replaces it too
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await board.locator('.pcard.big.empty').first().click();
  await expect(page.locator('.modal')).toContainText('Replace the flop');
  await page.locator('.modal').getByRole('button', { name: /Random/ }).first().click();
  await expect(board.locator('.pcard.big:not(.empty)')).toHaveCount(3);
  const f = await cards();
  expect(new Set(f).size).toBe(3);
  await page.keyboard.press('ArrowRight');
  await board.getByText(/^BTN.*to act$/).waitFor();
  await expect(page.getByText(/Duplicate card/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('reset hand brings the hand back to the start, and undo restores it', async ({ page, isMobile }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const board = page.locator('[data-mpanel~="board"]').first();
  await board.getByRole('button', { name: /^3x/ }).click();
  await board.getByRole('button', { name: /^Call/ }).click();
  await board.getByRole('button', { name: 'Random flop', exact: true }).click();
  await board.getByText('BB to act').waitFor();
  await board.getByRole('button', { name: 'Check', exact: true }).click();
  const tabs = page.locator('.ws-mobile-tabs');
  if (isMobile) await tabs.getByRole('button', { name: 'Timeline' }).click();
  await page.getByRole('button', { name: /Reset hand/ }).click();
  await page.locator('.modal').getByRole('button', { name: 'Reset hand' }).click();
  if (isMobile) await tabs.getByRole('button', { name: /^Board/ }).click();
  await board.getByText('BTN (hero) to act').waitFor();
  await expect(board.locator('.pcard.big:not(.empty)')).toHaveCount(0);
  await expect(page.locator('select[aria-label="Betting line"]')).toContainText('(0)');
  await page.getByRole('button', { name: /Undo/ }).click();
  await expect(board.locator('.pcard.big:not(.empty)')).toHaveCount(3);
  // with a starting range set, a second question offers to reset it too
  const mtab = tabs.getByRole('button', { name: /^Matrix/ });
  if (isMobile) await mtab.click();
  const mp = page.locator('[data-mpanel~="matrix"]').first();
  await mp.getByRole('button', { name: /^BB/ }).first().click();
  await mp.getByRole('button', { name: 'Edit BB range' }).click();
  await mp.getByRole('button', { name: 'Clear', exact: true }).click();
  await mp.getByLabel('Range notation').fill('QQ+,AKs');
  await mp.getByRole('button', { name: 'Set as starting range' }).click();
  await expect(mp.getByText('starting range set')).toBeVisible();
  if (isMobile) await tabs.getByRole('button', { name: 'Timeline' }).click();
  await page.getByRole('button', { name: /Reset hand/ }).click();
  await page.locator('.modal').getByRole('button', { name: 'Reset hand' }).click();
  await expect(page.locator('.modal')).toContainText('starting ranges for BB');
  await page.locator('.modal').getByRole('button', { name: 'Reset ranges too' }).click();
  if (isMobile) await mtab.click();
  await expect(mp.getByText('starting range set')).toHaveCount(0);
  await expect(mp.locator('.stat').first()).toContainText('1326');
  expect(errors).toEqual([]);
});

test('hand-strength breakdown under the matrix: filter rows, keep only, next street uses the filtered range', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const tabs = page.locator('.ws-mobile-tabs');
  const mtab = tabs.getByRole('button', { name: /^Matrix/ });
  const btab = tabs.getByRole('button', { name: /^Board/ });
  const mobile = await mtab.isVisible();
  const board = page.locator('[data-mpanel~="board"]').first();
  const mp = page.locator('[data-mpanel~="matrix"]').first();
  const sp = page.getByTestId('strength-panel');
  await board.getByRole('button', { name: /^3x/ }).click();
  await board.getByRole('button', { name: /^Call/ }).click();
  await board.getByRole('button', { name: 'Deal flop' }).click();
  await page.locator('.modal input').fill('Kh9h4d');
  await page.locator('.modal').getByRole('button', { name: 'Use text' }).click();
  const done = page.locator('.modal').getByRole('button', { name: 'Done' });
  if (await done.count()) await done.click();
  await board.getByText('BB to act').waitFor();
  if (mobile) await mtab.click();
  await expect(sp).toContainText('Hand strength on the flop');
  // made-hand rows add up to 100%
  const pcts = await sp.locator('.sgrp').first().locator('.sbar b').allInnerTexts();
  expect(Math.abs(pcts.reduce((t, x) => t + parseFloat(x), 0) - 100)).toBeLessThan(0.1);
  // funnel: top pair → its combos are coloured in the matrix, the summary shows the share
  await sp.getByRole('button', { name: 'Filter Top pair' }).click();
  await expect(sp.getByRole('button', { name: 'Filter Top pair' })).toHaveAttribute('aria-pressed', 'true');
  await expect(mp.locator('.hl-chip').first()).toContainText('Top pair');
  expect(await mp.locator('.matrix .cell.matched').count()).toBeGreaterThan(3);
  await expect(sp).toContainText(/Filter: Top pair — [\d.]+ combos/);
  const tpRaw = Number((await sp.locator('.srow', { hasText: /^Top pair/ }).locator('.scnt .muted').innerText()).replace(/\D/g, ''));
  // keep only top pair → recorded at this step; now top pair is 100% of the range
  await sp.getByRole('button', { name: 'Keep only these' }).click();
  await expect(sp.locator('.srow', { hasText: /^Top pair/ }).locator('.sbar b')).toHaveText('100.00%');
  await expect(sp).toContainText(`(${tpRaw})`);
  // next street: the breakdown is computed from the filtered range
  if (mobile) await btab.click();
  await board.getByRole('button', { name: 'Random turn', exact: true }).click();
  await page.getByRole('button', { name: 'Add and deal' }).click();
  await expect(board.locator('.pcard.big:not(.empty)')).toHaveCount(4);
  if (mobile) await mtab.click();
  await expect(sp).toContainText('Hand strength on the turn');
  const head = await sp.locator('.row').first().innerText();
  const turnRaw = Number(/\((\d+)\)/.exec(head)![1]);
  expect(turnRaw).toBeLessThanOrEqual(tpRaw);
  expect(turnRaw).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('Buckets colour mode paints sub-bucket colours; a bucket picked in the Buckets tab shows only that bucket', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const tabs = page.locator('.ws-mobile-tabs');
  const mtab = tabs.getByRole('button', { name: /^Matrix/ });
  const mobile = await mtab.isVisible();
  const board = page.locator('[data-mpanel~="board"]').first();
  const mp = page.locator('[data-mpanel~="matrix"]').first();
  await board.getByRole('button', { name: /^3x/ }).click();
  await board.getByRole('button', { name: /^Call/ }).click();
  await board.getByRole('button', { name: 'Deal flop' }).click();
  await page.locator('.modal input').fill('Kh9h4d');
  await page.locator('.modal').getByRole('button', { name: 'Use text' }).click();
  const done = page.locator('.modal').getByRole('button', { name: 'Done' });
  if (await done.count()) await done.click();
  await board.getByText('BB to act').waitFor();
  if (mobile) await mtab.click();
  await mp.getByLabel('Color mode', { exact: true }).selectOption('bucket');
  // every live combo in its sub-bucket colour, legend lists the sub-buckets, no highlight outlines
  const legend = mp.getByTestId('sub-legend');
  await expect(legend).toBeVisible();
  expect(await legend.locator('.hl-chip').count()).toBeGreaterThan(8);
  expect(await mp.locator('.matrix .cell.colored').count()).toBeGreaterThan(30);
  await expect(mp.locator('.matrix .cell.matched')).toHaveCount(0);
  // pick a bucket in the Buckets tab: only that bucket, in its colour
  if (mobile) await tabs.getByRole('button', { name: /^Tools/ }).click();
  await page.getByRole('button', { name: 'Buckets', exact: true }).first().click();
  await page.locator('details:has-text("Flop Drill buckets") tr.clickable:not(.sub)', { hasText: 'SDV' }).first().click();
  if (mobile) await mtab.click();
  await expect(legend).toHaveCount(0);
  await expect(mp.locator('.hl-chip').first()).toContainText('SDV');
  const colored = await mp.locator('.matrix .cell.colored').count();
  expect(colored).toBeGreaterThan(0);
  expect(colored).toBeLessThan(await mp.locator('.matrix .cell:not(.impossible)').count());
  // clearing goes back to the sub-bucket view; a legend chip shows just that sub-bucket
  await mp.getByRole('button', { name: 'Clear highlight' }).click();
  await expect(legend).toBeVisible();
  await legend.locator('.hl-chip').first().click();
  await expect(mp.locator('.hl-chip').first()).not.toContainText('Sub-buckets');
  await expect(legend).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('preflop charts: mark hands per seat and situation, suit by suit; the hand uses them', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const tabs = page.locator('.ws-mobile-tabs');
  const mtab = tabs.getByRole('button', { name: /^Matrix/ });
  const mobile = await mtab.isVisible();
  const board = page.locator('[data-mpanel~="board"]').first();
  const mp = page.locator('[data-mpanel~="matrix"]').first();
  if (mobile) await mtab.click();
  await mp.getByRole('button', { name: /Preflop charts/ }).click();
  const m = page.getByTestId('preflop-charts');
  await m.getByLabel('Chart seat').selectOption('BB');
  await m.getByLabel('Chart situation').selectOption('vsOpen');
  // every seat's situations are listed; BB cannot be unopened
  await expect(m.locator('.pfc-overview tr', { hasText: /^BB/ }).locator('td').nth(1)).toHaveText('—');
  await m.getByRole('button', { name: 'Defend (call)', exact: true }).click();
  await m.getByLabel('Chart notation').fill('KQs,99,AKo');
  await m.getByRole('button', { name: 'Mark as Defend (call)' }).click();
  await m.getByRole('button', { name: '3-bet', exact: true }).click();
  await m.getByLabel('Chart notation').fill('AA');
  await m.getByRole('button', { name: 'Mark as 3-bet' }).click();
  // hand-class table: 22 defend combos, 6 to 3-bet
  await expect(m.locator('.pfc-table tr.tot').first()).toContainText('22.0');
  await expect(m.locator('.pfc-table tr.tot').first()).toContainText('6.0');
  // suit by suit: unmark one AKo combo from the combo chips
  await m.getByRole('button', { name: 'Defend (call)', exact: true }).click();
  const akoCls = await m.locator('.pfc-grid .cell', { hasText: /^AKo$/ }).getAttribute('data-cls');
  await m.locator(`.pfc-grid .cell[data-cls="${akoCls}"]`).click(); // fully marked → unmarks the class
  await expect(m.locator('.pfc-table tr.tot').first()).toContainText('10.0');
  await m.locator(`.pfc-grid .cell[data-cls="${akoCls}"]`).click(); // marks it again
  await expect(m.locator('.pfc-table tr.tot').first()).toContainText('22.0');
  await m.getByTestId('chart-combos').locator('.pfc-combo').first().click(); // one AKo combo off
  await expect(m.locator('.pfc-table tr.tot').first()).toContainText('21.0');
  // suit filter: only ♣ ticked → clicking KQs unmarks just K♣Q♣
  for (const su of ['♠', '♥', '♦']) await m.getByLabel(`Paint ${su} combos`).uncheck();
  const kqs = await m.locator('.pfc-grid .cell', { hasText: /^KQs$/ }).getAttribute('data-cls');
  await m.locator(`.pfc-grid .cell[data-cls="${kqs}"]`).click();
  await expect(m.locator('.pfc-table tr.tot').first()).toContainText('20.0');
  await m.locator(`.pfc-grid .cell[data-cls="${kqs}"]`).click();
  await expect(m.locator('.pfc-table tr.tot').first()).toContainText('21.0');
  await page.locator('.modal').getByRole('button', { name: 'Close' }).click();
  await expect(mp.getByRole('button', { name: /Preflop charts… \(1\)/ })).toBeVisible();
  // play: BTN opens, BB calls → BB's range is exactly the charted defend hands
  if (mobile) await tabs.getByRole('button', { name: /^Board/ }).click();
  await board.getByRole('button', { name: /^3x/ }).click();
  await board.getByRole('button', { name: /^Call/ }).click();
  if (mobile) await mtab.click();
  await mp.locator('.tabs').getByRole('button', { name: /^BB/ }).click();
  await expect(mp.locator('.stat').first()).toContainText('21');
  // the combo pop-up opens the chart editor on that hand
  await mp.locator('.matrix .cell[data-cls="0"]').click();
  await page.locator('.modal').getByRole('button', { name: /Mark AA in a preflop chart/ }).click();
  await expect(page.getByTestId('chart-combos')).toContainText('AA');
  await m.getByLabel('Use my charts in this hand').uncheck();
  await page.locator('.modal').getByRole('button', { name: 'Close' }).click();
  await expect(mp.locator('.stat').first()).not.toContainText(/^21$/);
  expect(Number(await mp.locator('.stat b').first().innerText())).toBeGreaterThan(100);
  expect(errors).toEqual([]);
});

test('preflop charts: starting range shown and enforced, quick select, exact weights, recommendation', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const mtab = page.locator('.ws-mobile-tabs').getByRole('button', { name: /^Matrix/ });
  if (await mtab.isVisible()) await mtab.click();
  const mp = page.locator('[data-mpanel~="matrix"]').first();
  await mp.getByRole('button', { name: /^BB/ }).first().click();
  await mp.getByRole('button', { name: 'Edit BB range' }).click();
  await mp.getByRole('button', { name: 'Clear', exact: true }).click();
  await mp.getByLabel('Range notation').fill('QQ+,AKs,JTs,T9s:0.5');
  await mp.getByRole('button', { name: 'Set as starting range' }).click();
  await mp.getByRole('button', { name: /Preflop charts/ }).click();
  const m = page.getByTestId('preflop-charts');
  await m.getByLabel('Chart seat').selectOption('BB');
  await m.getByLabel('Chart situation').selectOption('vsOpen');
  // the starting range is shown, with its exact weighted combo count
  await expect(m.getByTestId('chart-start')).toContainText('30 combos (28.0 after partial weights)');
  await expect(m.getByTestId('chart-start')).toContainText('QQ+');
  await expect(m.locator('.pfc-grid .cell.out')).toHaveCount(169 - 6);
  await m.getByRole('button', { name: 'Defend (call)', exact: true }).click();
  // a hand outside the starting range: pop-up, nothing marked
  await m.locator('.pfc-grid .cell', { hasText: /^22$/ }).click();
  const dlg = page.getByRole('dialog', { name: 'Not in the starting range' });
  await expect(dlg).toContainText("22 is not in BB's starting range");
  await dlg.getByRole('button', { name: 'OK' }).click();
  await expect(m.locator('.pfc-table tr.tot').first()).toContainText('0.0');
  // quick select: suited connectors → only AKs (4), JTs (4) and T9s at its half weight (2)
  const qs = m.getByTestId('quick-select');
  await qs.getByRole('button', { name: 'Suited connectors' }).click();
  const total = m.locator('.pfc-table tr.tot').first();
  await expect(total).toContainText('28.0');
  await expect(total).toContainText('28.010.0');
  await qs.getByRole('button', { name: 'Big pairs JJ+' }).click();
  await expect(total).toContainText('28.028.0');
  await qs.getByRole('button', { name: 'Keep only' }).click();
  await qs.getByRole('button', { name: 'Pocket pairs' }).click();
  await expect(total).toContainText('28.018.0');
  await qs.getByRole('button', { name: 'Remove' }).click();
  await qs.getByRole('button', { name: 'Big pairs JJ+' }).click();
  await expect(m.locator('.pfc-note').first()).toContainText('—');
  // recommendation box: lines built from the starting range only; apply it
  const adv = m.getByTestId('chart-advice');
  await expect(adv).toContainText('Recommendation');
  await expect(adv).toContainText('not solver output');
  // a narrow starting range shrinks the value band; it never pulls JTs into "3-bet for value"
  await expect(adv.locator('tbody tr').first().locator('.pfc-adv-hands')).toHaveText('QQ+,AKs');
  for (const t of await adv.locator('tbody').first().locator('.pfc-adv-hands').allInnerTexts()) expect(t).not.toMatch(/\b22\b/);
  await adv.getByText(/Whole picture for BB/).click();
  await expect(m.getByTestId('chart-picture').locator('tbody tr')).toHaveCount(5);
  await expect(m.getByTestId('chart-picture')).toContainText('3-bet');
  await adv.getByRole('button', { name: 'Use as this chart' }).click();
  const marked = await m.locator('.pfc-note').allInnerTexts();
  expect(marked.join(' ')).toMatch(/QQ|KK|AA|AKs/);
  expect(errors).toEqual([]);
});

test('preflop chart recommendations: pick and adjust the opponent profile', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const mtab = page.locator('.ws-mobile-tabs').getByRole('button', { name: /^Matrix/ });
  if (await mtab.isVisible()) await mtab.click();
  await page.locator('[data-mpanel~="matrix"]').first().getByRole('button', { name: /Preflop charts/ }).click();
  const m = page.getByTestId('preflop-charts');
  await m.getByLabel('Chart seat').selectOption('BTN');
  await m.getByLabel('Chart situation').selectOption('vsOpen');
  await m.getByLabel('Chart opener').selectOption('CO');
  const opp = m.getByTestId('chart-opponent');
  const adv = m.getByTestId('chart-advice');
  const value = adv.locator('table').first().locator('tbody tr').first();
  await opp.getByLabel('Opponent profile').selectOption({ label: 'Nit' });
  await expect(adv).toContainText('Opponent profile: Nit');
  const nit = await value.innerText();
  await opp.getByLabel('Opponent profile').selectOption({ label: 'Maniac' });
  await expect(adv).toContainText('Opponent profile: Maniac');
  await expect(value).not.toHaveText(nit);
  await expect(value.locator('.pfc-delta.up')).toBeVisible(); // wider than against an average player
  // the arrows step through the profiles
  await opp.getByRole('button', { name: 'Next profile' }).click();
  await expect(adv).not.toContainText('Opponent profile: Maniac');
  // every attribute is adjustable; the advice follows
  await opp.getByLabel('Opponent profile').selectOption({ label: 'Unknown' });
  await expect(m.getByTestId('opponent-tuner').locator('input[type=range]')).toHaveCount(21);
  await opp.getByLabel('Opponent Calling tendency').fill('0.95');
  await expect(opp).toContainText('adjusted — not saved');
  await expect(adv).toContainText('Calling tendency 95%');
  await expect(m.getByTestId('chart-picture')).toContainText('(adjusted)');
  await opp.getByRole('button', { name: 'Save as new profile…' }).click();
  await page.getByRole('dialog', { name: 'Save opponent profile' }).getByRole('button', { name: 'OK' }).click();
  await expect(opp.getByLabel('Opponent profile')).toContainText('Unknown (adjusted) (yours)');
  await opp.getByRole('button', { name: 'Give CO this profile in the hand' }).click();
  await expect(opp.getByLabel('Opponent profile').locator('option').first()).toContainText("CO's profile in this hand (Unknown (adjusted))");
  // your own profiles can be deleted from the dropdown; seats using it fall back to Unknown
  await opp.getByRole('button', { name: /Delete profile/ }).click();
  const del = page.getByRole('dialog', { name: 'Delete profile' });
  await expect(del).toContainText('CO uses it in this hand');
  await del.getByRole('button', { name: 'Delete' }).click();
  await expect(opp.getByLabel('Opponent profile')).not.toContainText('(yours)');
  await expect(opp.getByLabel('Opponent profile').locator('option').first()).toContainText("CO's profile in this hand (Unknown)");
  await expect(opp.getByRole('button', { name: /Delete profile/ })).toHaveCount(0); // built-ins can't be deleted
  expect(errors).toEqual([]);
});

test('opponent profiles: create, save as new, delete; linked to the range quick select and the chart editor', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  const newProfile = async (button: RegExp, name: string) => {
    await page.getByRole('button', { name: button }).click();
    const d = page.getByRole('dialog', { name: 'New opponent profile' });
    await d.locator('input').fill(name);
    await d.getByRole('button', { name: 'OK' }).click();
    await expect(page.getByLabel('Profile name')).toHaveValue(name);
  };
  await nav(page, 'Opponent profiles');
  await newProfile(/^\+ New opponent$/, 'Villain A');
  await page.getByLabel('VPIP base').fill('60');
  await expect(page.getByTestId('profile-autosave')).toContainText('✓ Saved');
  await newProfile(/Save as new opponent/, 'Villain B');
  await expect(page.getByLabel('VPIP base')).toHaveValue('60');
  // workspace: the range editor's quick select lists the profiles
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const mtab = page.locator('.ws-mobile-tabs').getByRole('button', { name: /^Matrix/ });
  const openEditor = async () => {
    if (await mtab.isVisible()) await mtab.click();
    await page.locator('[data-mpanel~="matrix"]').first().getByRole('button', { name: /^Edit BTN range/ }).click();
    return page.getByTestId('profile-quick-select');
  };
  let qs = await openEditor();
  const chipA = qs.getByRole('button', { name: /^Villain A/ });
  const wideA = await chipA.innerText();
  const count = page.locator('[data-mpanel~="matrix"]').first().getByText(/combos \(/);
  await qs.getByRole('button', { name: /^Nit/ }).click();
  const nitTxt = await count.innerText();
  await chipA.click();
  await expect(count).not.toHaveText(nitTxt);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  // edit the profile → the chip follows at once
  await nav(page, 'Opponent profiles');
  await page.getByRole('button', { name: /^Villain A/ }).click();
  await page.getByLabel('VPIP base').fill('15');
  await nav(page, 'Hand workspace');
  qs = await openEditor();
  await expect(qs.getByRole('button', { name: /^Villain A/ })).not.toHaveText(wideA);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  // the chart editor's opponent dropdown has them too
  await page.locator('[data-mpanel~="matrix"]').first().getByRole('button', { name: /Preflop charts/ }).click();
  await expect(page.getByTestId('chart-opponent').getByLabel('Opponent profile')).toContainText('Villain B (yours)');
  await page.locator('.modal').getByRole('button', { name: 'Close' }).click();
  // delete → gone everywhere
  await nav(page, 'Opponent profiles');
  await page.getByRole('button', { name: /^Villain B/ }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('dialog', { name: 'Delete profile' }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('button', { name: /^Villain B/ })).toHaveCount(0);
  await nav(page, 'Hand workspace');
  qs = await openEditor();
  await expect(qs.getByRole('button', { name: /^Villain B/ })).toHaveCount(0);
  await expect(qs.getByRole('button', { name: /^Villain A/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('rake: pot odds, range model and recommendations follow the rake entered in Setup', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/');
  await nav(page, 'Dashboard');
  await page.getByRole('button', { name: /New hand/ }).first().click();
  await page.locator('.modal').getByRole('button', { name: /^Create/ }).click();
  const tabs = page.locator('.ws-mobile-tabs');
  const mobile = await tabs.isVisible();
  const setup = page.locator('[data-mpanel="setup"]');
  const board = page.locator('[data-mpanel~="board"]').first();
  if (mobile) await tabs.getByRole('button', { name: 'Board & actions' }).click();
  await expect(board.getByText('Req. equity', { exact: true })).toBeVisible();
  const before = await board.getByText('Req. equity', { exact: true }).locator('..').innerText();
  if (mobile) await tabs.getByRole('button', { name: 'Setup' }).click();
  await expect(setup.getByTestId('rake-impact')).toContainText('No rake');
  await setup.locator('span:text-is("Rake cap") + input').fill('7');
  await expect(setup.getByTestId('rake-impact')).toContainText('A rake cap alone does nothing');
  await setup.locator('span:text-is("Rake %") + input').fill('10');
  await setup.locator('span:text-is("Drop / hand") + input').fill('1');
  await expect(setup.getByTestId('rake-impact')).toContainText('Rake 10% up to 7 + 1 drop');
  await expect(setup.getByTestId('rake-impact')).toContainText('calls and limps ×');
  if (mobile) await tabs.getByRole('button', { name: 'Board & actions' }).click();
  const raked = board.getByText('Req. equity (after rake)');
  await expect(raked).toBeVisible();
  expect(await raked.locator('..').innerText()).not.toEqual(before);
  await expect(board.getByText('Pot odds (after rake)')).toBeVisible();
  // the chart recommendations mention it
  if (mobile) await tabs.getByRole('button', { name: /^Matrix/ }).click();
  await page.locator('[data-mpanel~="matrix"]').first().getByRole('button', { name: /Preflop charts/ }).click();
  const m = page.getByTestId('preflop-charts');
  await m.getByLabel('Chart seat').selectOption('BTN');
  await m.getByLabel('Chart situation').selectOption('vsOpen');
  await expect(m.getByTestId('advice-rake')).toContainText('Rake 10%');
  await expect(m.getByTestId('chart-advice')).toContainText('Calling and limping ranges shrink');
  expect(errors).toEqual([]);
});
