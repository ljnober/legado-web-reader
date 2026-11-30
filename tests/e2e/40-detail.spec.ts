// ============ 用例 5/6：详情页渲染 + 加书架 ============
// 5. 详情页：书名/作者/简介渲染、目录 5 章可见、加入书架按钮可用
// 6. 加入书架 → 跳转/手动进书架 → 卡片存在

import { expect, test } from './fixtures/base';
import {
  ConsoleCollector,
  expectShelfCard,
  expectSourceVisible,
  gotoHash,
  searchAndWaitResults,
} from './helpers';

test('详情页：书名/作者/简介渲染、目录 5 章可见、加入书架按钮可用', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  await expectSourceVisible(page, 'Mock测试源');

  // 从搜索进详情（完整链路：搜索卡片 → 详情）
  await searchAndWaitResults(page, '剑');
  await page.locator('.MuiListItem-root').filter({ hasText: '剑来' }).first().click();
  await expect(page).toHaveURL(/#\/detail\//);

  // --- 详情信息渲染 ---
  await expect(page.getByRole("heading", { name: "剑来" }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('作者：烽火戏诸侯')).toBeVisible();
  await expect(page.getByText(/大千世界，无奇不有/).first()).toBeVisible(); // 简介（ruleBookInfo intro）
  await expect(page.getByText(/来源：http:\/\/127\.0\.0\.1:9814/)).toBeVisible();

  // --- 目录：mock 站 5 章，全部可见（分页 100 章/页 → 单页全展示） ---
  await expect(page.getByText('目录（5 章）')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('第一章 试炼')).toBeVisible();
  await expect(page.getByText('第二章 入山')).toBeVisible();
  await expect(page.getByText('第三章 惊蛰')).toBeVisible();
  await expect(page.getByText('第四章 杏花')).toBeVisible();
  await expect(page.getByText('第五章 远游')).toBeVisible();

  // --- 加入书架按钮可用（未加书架时显示） ---
  const addBtn = page.getByRole('button', { name: '加入书架' });
  await expect(addBtn).toBeVisible();
  await expect(addBtn).toBeEnabled();

  collector.dump(testInfo);
});

test('加入书架 → 手动进书架 → 卡片存在', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  await expectSourceVisible(page, 'Mock测试源');

  // 搜索 → 详情 → 加入书架
  await searchAndWaitResults(page, '剑');
  await page.locator('.MuiListItem-root').filter({ hasText: '剑来' }).first().click();
  await expect(page.getByRole("heading", { name: "剑来" }).first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: '加入书架' }).click();

  // 加入后按钮切换为「继续阅读」（inShelf=true）
  await expect(page.getByRole('button', { name: '继续阅读' })).toBeVisible({ timeout: 10_000 });

  // 手动进书架验卡片
  await expectShelfCard(page, '剑来');

  collector.dump(testInfo);
});
