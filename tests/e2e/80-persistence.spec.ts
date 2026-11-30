// ============ 用例 13：reload 全局持久化 ============
// 做完用例 6-8 后（书架有《剑来》、进度在第2章、TXT/EPUB 本地书也已入库）整页 reload：
// - 书架卡片仍在（IndexedDB books 表持久化）
// - 阅读进度仍在（书架卡片进度文案 + 重进阅读页恢复第2章）

import { expect, test } from './fixtures/base';
import { ConsoleCollector, gotoHash } from './helpers';

test('reload 全局持久化：书架卡片仍在、阅读进度仍在', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  // --- 前置：书架已有《剑来》（40/50 号 spec 已加书架 + 读到第2章） ---
  await gotoHash(page, 'shelf');
  await expect(page.getByText('剑来').first()).toBeVisible({ timeout: 15_000 });

  // --- 整页 reload ---
  await page.reload();
  await expect(page).toHaveURL(/#\/shelf/);

  // --- 书架卡片仍在 ---
  await expect(page.getByText('剑来').first()).toBeVisible({ timeout: 15_000 });

  // --- 进度仍在：书架卡片显示进度文案（第 2 章 · xx%） ---
  await expect(page.getByText(/第 2 章/).first()).toBeVisible({ timeout: 15_000 });

  // --- 重进阅读页验证章节恢复 ---
  await page.getByText('剑来').first().click();
  await expect(page).toHaveURL(/#\/read\//);
  await expect(page.getByText(/第二段正文（书1 章2）/).first()).toBeVisible({ timeout: 30_000 });
  // 不是第 1 章
  await expect(page.getByText(/第一段正文（书1 章1）/)).toBeHidden();

  collector.dump(testInfo);
});

// 收尾健康检查：书源/书架均持久化完好（与用例 2 互补，确认最终状态健康）
test('收尾健康检查：书源/书架均持久化完好', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  await page.reload();

  // 书源（IDB sources 表）
  await gotoHash(page, 'sources');
  await expect(page.getByText('Mock测试源').first()).toBeVisible({ timeout: 15_000 });

  // 书架（IDB books 表：《剑来》+ TXT + EPUB 三本）
  await gotoHash(page, 'shelf');
  await expect(page.getByText('剑来').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('test-book').first()).toBeVisible();
  await expect(page.getByText('E2E测试之书').first()).toBeVisible();

  collector.dump(testInfo);
});
