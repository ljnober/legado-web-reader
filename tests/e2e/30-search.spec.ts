// ============ 用例 4：搜索"剑"（用户报障场景：搜索后全部空白） ============
// - 输入关键字 → 多源并发流式结果 → 断言 ≥1 条含"剑来"
// - 若空白：记录页面快照 + console 全部输出（失败时 Playwright 自动 screenshot + trace）
// - 点结果进详情（为用例 5/6/7/8 铺路）

import { expect, test } from './fixtures/base';
import {
  ConsoleCollector,
  MOCK_SITE,
  expectSourceVisible,
  gotoHash,
  searchAndWaitResults,
} from './helpers';

test('搜索"剑"：结果卡片出现（报障场景，30s 宽松超时）→ 含剑来 → 点进详情', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  // 前置：书源已导入且 enabled（20-sources 落库，IndexedDB 跨用例共享）
  await expectSourceVisible(page, 'Mock测试源');

  // --- 搜索 ---
  await gotoHash(page, 'search');
  const input = page.getByPlaceholder('搜索书名 / 作者');
  await expect(input).toBeVisible();

  // 空态提示：有 1 个启用书源
  await expect(page.getByText(/将在 1 个启用书源中并发搜索/)).toBeVisible();

  await input.fill('剑');
  await input.press('Enter');

  // --- 报障场景核心断言：结果卡片（BookListCard 的 ListItem）在 30s 内出现 ---
  const resultCard = page.locator('.MuiListItem-root').filter({ hasText: '剑来' });
  const appeared = await resultCard
    .first()
    .waitFor({ state: 'visible', timeout: 30_000 })
    .then(() => true)
    .catch(() => false);

  if (!appeared) {
    // 空白复现！记录页面快照与 console 输出（截图/trace 由 playwright 配置自动保留）
    const snapshot = await page.evaluate(() => document.body.innerText.slice(0, 3000));
    const progressRendered = await page
      .getByText(/已完成/)
      .first()
      .isVisible()
      .catch(() => false);
    console.log('【搜索空白复现】body 文本快照：\n', snapshot);
    console.log('【搜索空白复现】进度条区域是否渲染：', progressRendered);
    await testInfo.attach('search-blank-snapshot.txt', {
      body: snapshot,
      contentType: 'text/plain',
    });
  }
  expect(appeared, '搜索"剑"后 30s 内结果卡片未出现（用户报障的"全部空白"场景）').toBe(true);

  // --- 结果内容断言：书名 + 作者 + 最新章节 ---
  await expect(resultCard.first()).toContainText('烽火戏诸侯');
  await expect(resultCard.first()).toContainText('第八百章 落魄山');

  // --- mock 站健康（链路连通性的直接证据） ---
  const healthy = await page.evaluate(async (base) => {
    try {
      const res = await fetch(`${base}/healthz`);
      return res.ok;
    } catch {
      return false;
    }
  }, MOCK_SITE);
  expect(healthy).toBe(true);

  // --- 点结果进详情 ---
  await resultCard.first().click();
  await expect(page).toHaveURL(/#\/detail\//);
  // 详情页渲染书名（详细断言在 30-detail.spec）
  await expect(page.getByRole("heading", { name: "剑来" }).first()).toBeVisible({ timeout: 30_000 });

  collector.dump(testInfo);
});
