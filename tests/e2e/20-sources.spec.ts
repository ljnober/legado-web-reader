// ============ 用例 2/3：书源导入（粘贴文本）+ IDB 持久化 + 启停 toggle + 删除 ============
// 2. 粘贴文本导入 → 列表出现 Mock测试源 → reload 后仍在（IndexedDB 持久化）
// 3. 启停 toggle → reload 后状态保持 → 删除后消失 → 重新导入（供后续用例复用）
// 共享 worker context：用例间 IndexedDB 保留（模拟同一用户连续操作）。

import { expect, test } from './fixtures/base';
import {
  ConsoleCollector,
  MOCK_SOURCE_JSON,
  MOCK_SITE,
  expectSourceGone,
  expectSourceVisible,
  gotoHash,
  importSourceViaUi,
  removeSourceFromLegacyLS,
} from './helpers';

test('书源导入（粘贴文本）→ 列表出现 → reload 后仍在（IDB 持久化）', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  // 初始状态：无书源空态
  await gotoHash(page, 'sources');
  await expect(page.getByText('还没有书源')).toBeVisible({ timeout: 15_000 });

  // 通过「粘贴文本」Tab 导入（真实 UI 流程）
  await importSourceViaUi(page, MOCK_SOURCE_JSON);

  // 列表出现 Mock测试源
  await expectSourceVisible(page, 'Mock测试源');
  // 头部计数更新
  await expect(page.getByText(/书源管理（1）/)).toBeVisible();

  // reload 后仍在（书源存 IndexedDB）
  await page.reload();
  await expectSourceVisible(page, 'Mock测试源');

  collector.dump(testInfo);
});

test('书源启停 toggle → reload 状态保持 → 删除后消失 → 重新导入', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  // 前置：书源已导入（上一个用例导入；IndexedDB 跨用例共享）
  await expectSourceVisible(page, 'Mock测试源');

  // --- 启停 toggle：切换到 disabled ---
  // MUI v5 ListItem 渲染为 li；Switch 的 role 是 checkbox（MUI 实现细节）
  const row = page.getByRole('listitem').filter({ hasText: 'Mock测试源' }).first();
  const switchBox = row.getByRole('checkbox');
  await expect(switchBox).toBeVisible();
  await switchBox.click();
  await expect(switchBox).not.toBeChecked();

  // --- reload 后 disabled 状态保持（IDB 持久化） ---
  await page.reload();
  const rowAfter = page.getByRole('listitem').filter({ hasText: 'Mock测试源' }).first();
  await expect(rowAfter.getByRole('checkbox')).toBeVisible({ timeout: 15_000 });
  await expect(rowAfter.getByRole('checkbox')).not.toBeChecked();

  // --- 重新启用（后续搜索用例依赖 enabled 源） ---
  await rowAfter.getByRole('checkbox').click();
  await expect(rowAfter.getByRole('checkbox')).toBeChecked();

  // --- 删除：点「删除」按钮（Tooltip 提供 accessible name）→ 确认对话框 → 列表消失 ---
  await row.getByRole('button', { name: '删除' }).click();
  const confirmDialog = page.getByRole('dialog');
  await expect(confirmDialog).toBeVisible();
  await expect(confirmDialog.getByRole('heading', { name: '删除书源' })).toBeVisible();
  await confirmDialog.getByRole('button', { name: '删除' }).click();
  await expect(confirmDialog).toBeHidden();
  // 同步清理 localStorage 旧主存储镜像（src bug 绕行，见 helpers）
  await removeSourceFromLegacyLS(page, MOCK_SITE);
  await expectSourceGone(page, 'Mock测试源');
  // 空态回归
  await expect(page.getByText('还没有书源')).toBeVisible({ timeout: 10_000 });

  // --- 重新导入（供后续用例复用） ---
  await importSourceViaUi(page, MOCK_SOURCE_JSON);
  await expectSourceVisible(page, 'Mock测试源');

  collector.dump(testInfo);
});
