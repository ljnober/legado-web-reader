// ============ 用例 1：smoke 冒烟 —— 首页加载、标题、三 Tab 导航切换、无 console error ============
// 独立存储（用 browser fixture 自带新 context）：首个用例，验证全新用户首启体验。

import { expect, test } from '@playwright/test';
import { ConsoleCollector } from './helpers';

test('smoke：首页加载、标题、三 Tab 导航切换、无 console error', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  // 1. 首页（#/ 默认重定向到 #/shelf）
  await page.goto('/');
  await expect(page).toHaveTitle('阅读 · Web');
  await expect(page).toHaveURL(/#\/shelf/);

  // 2. 书架空态（全新浏览器上下文无书架数据）
  await expect(page.getByText('书架还是空的')).toBeVisible({ timeout: 15_000 });

  // 3. 三 Tab 导航：书架 → 发现 → 我的 → 书架
  // 底部 Tab 是 BottomNavigationAction（exact 匹配避免撞上空态按钮「去发现」）
  await page.getByRole('button', { name: '发现', exact: true }).click();
  await expect(page).toHaveURL(/#\/explore/);
  await expect(page.getByText('还没有可探索的书源')).toBeVisible({ timeout: 15_000 });

  await page.getByRole('button', { name: '我的', exact: true }).click();
  await expect(page).toHaveURL(/#\/profile/);
  await expect(page.getByText('书源管理', { exact: true }).first()).toBeVisible();

  // 直跳回书架（BottomTabBar 书架按钮 label 与 AppBar 文案易混）
  await page.getByRole('button', { name: '书架', exact: true }).click();
  await expect(page).toHaveURL(/#\/shelf/);

  // 4. 无 console error / pageerror
  expect(errors, `页面不应有 console error：\n${errors.join('\n')}`).toEqual([]);

  collector.dump(testInfo);
});
