/**
 * お客様に渡す見積書（2026-12-04 ユーザー「売れるようにする」）:
 * 器具・ますが見積の金額に入る／見積番号・有効期限・支払条件・登録番号・印の欄／お客様用と社内用の PDF を分ける。
 */
import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createProject, evidence, freshApp, planToScreen, show, tap, touchSession } from './helpers';

const tapMm = async (page: Page, x: number, y: number, touch: Awaited<ReturnType<typeof touchSession>>) => tap(page, await planToScreen(page, x, y), touch);
const fillCommit = async (page: Page, testId: string, value: string) => {
  const el = page.getByTestId(testId);
  await el.fill(value);
  await el.blur();
};

test('トイレの取付費が見積に入り、見積書の欄を入れて、見積書PDF と 社内用PDF を別に保存できる', async ({ page }) => {
  await freshApp(page);
  await createProject(page, '見積書テスト', { blank: true });
  await show(page, '2D');
  const touch = await touchSession(page);
  await page.getByTestId('tool-fixture').click();
  await page.getByTestId('fixture-toilet').click();
  await tapMm(page, 2000, 2000, touch);
  await expect(page.getByTestId('notice')).toContainText('トイレを置きました');

  await page.getByTestId('open-estimate').click();
  await page.getByTestId('tab-parts').click();
  await expect(page.getByTestId('equipment-table')).toContainText('トイレ');

  // トイレは施主支給: 材料 0、取付 8,000円
  await page.getByTestId('tab-price').click();
  const row = page.locator('[data-key="fix|toilet"]');
  await expect(row).toContainText('未登録');
  const labor = row.getByTestId('price-labor');
  await labor.fill('8000');
  await labor.press('Enter');

  await page.getByTestId('tab-quote').click();
  await expect(page.getByTestId('quote-table')).toContainText('トイレ 取付');
  await fillCommit(page, 'q-client', '沖縄 太郎');
  await fillCommit(page, 'q-quote-no', 'Q-2026-012');
  await fillCommit(page, 'q-validity', '発行日から30日');
  await fillCommit(page, 'q-reg-no', 't1234567890123');
  await expect(page.getByTestId('q-reg-no')).toHaveValue('T1234567890123');
  await expect(page.getByTestId('q-reg-no-warn')).toHaveCount(0);
  await page.getByTestId('q-seal').check();
  await page.screenshot({ path: evidence('quote-01-fields') });

  const [pdf] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-pdf').click()]);
  expect(pdf.suggestedFilename()).toMatch(/^見積書テスト_見積書_\d{8}\.pdf$/);
  expect(readFileSync(await pdf.path()).subarray(0, 5).toString()).toBe('%PDF-');
  const [internal] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-pdf-internal').click()]);
  expect(internal.suggestedFilename()).toMatch(/^見積書テスト_見積書_社内用_\d{8}\.pdf$/);
  expect(readFileSync(await internal.path()).subarray(0, 5).toString()).toBe('%PDF-');
  // 社内用はお客様用より長い（数量表・器具・ます・要確認のページ）
  expect(readFileSync(await internal.path()).length).toBeGreaterThan(readFileSync(await pdf.path()).length);

  // 次の現場: 前の現場と同じ発行者・条件を入れる（宛名・見積番号は入れない）
  await page.getByTestId('close-estimate').click();
  await page.getByTestId('back-home').click();
  await createProject(page, '次の現場', { blank: true });
  await page.getByTestId('open-estimate').click();
  await page.getByTestId('tab-quote').click();
  await page.getByTestId('q-use-last').click();
  await expect(page.getByTestId('q-reg-no')).toHaveValue('T1234567890123');
  await expect(page.getByTestId('q-validity')).toHaveValue('発行日から30日');
  await expect(page.getByTestId('q-seal')).toBeChecked();
  await expect(page.getByTestId('q-client')).toHaveValue('');
  await expect(page.getByTestId('q-quote-no')).toHaveValue('');
  await page.screenshot({ path: evidence('quote-02-use-last') });
});
