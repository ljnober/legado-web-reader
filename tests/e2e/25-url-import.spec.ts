// ============ 用例：URL 导入必须真正落库 + 去重/去空统计展示 ============
// 回归点：importFromUrl 曾只把结果回传给弹窗、不写 store/IDB，
// 导致弹窗显示"成功"但书源列表仍为空（aoaostar 3907 条合集导入后看不到任何源）。
// 本用例用 route 拦截书源直链，返回含重复 URL + 空对象的 JSON，验证：
//   1. 去重后唯一源进入列表（不是原始条数）
//   2. reload 后仍在（真正落 IDB）
//   3. 弹窗如实展示"去重 N 条 / 剔除空条目 N 条"

// 使用 Playwright 原生 test：本用例导入 3 个源，若用共享 worker context 会污染
// 后续依赖「仅 1 个 Mock测试源」的用例链，故独立 context 隔离。
import { expect, test } from '@playwright/test';
import { MOCK_SITE, gotoHash } from './helpers';

const SOURCE_URL = 'https://example.test/big-sources.json';

/** 构造：3 个唯一源 + 2 条同 URL 重复 + 1 个空对象 */
function bigSourceJson(): string {
  const mk = (name: string, url: string) => ({
    bookSourceName: name,
    bookSourceUrl: url,
    searchUrl: `${MOCK_SITE}/search?q={{key}}`,
    rule: { search: { list: '.book', name: '.title' } },
  });
  return JSON.stringify([
    mk('源A', 'https://a.test'),
    mk('源B', 'https://b.test'),
    mk('源C', 'https://c.test'),
    mk('源A重复', 'https://a.test'),
    mk('源B重复', 'https://b.test'),
    {},
  ]);
}

test('URL 导入：去重后落库 + reload 保持 + 统计如实展示', async ({ page }) => {
  // 拦截书源直链：真实 UI 走「网络 URL」Tab
  await page.route(SOURCE_URL, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: bigSourceJson(),
    }),
  );

  await gotoHash(page, 'sources');
  await expect(page.getByText('还没有书源')).toBeVisible({ timeout: 15_000 });

  await page.getByText('导入', { exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('书源 JSON 直链').fill(SOURCE_URL);
  await dialog.getByRole('button', { name: '导入', exact: true }).click();

  // 统计文案：原始 6 → 有效 3（去重 2 / 去空 1）
  await expect(dialog.getByText(/去重 2 条、剔除空条目 1 条/)).toBeVisible({ timeout: 15_000 });
  await dialog.getByRole('button', { name: '关闭' }).click();
  await expect(dialog).toBeHidden();

  // 列表只出现 3 个唯一源，重复源不占条目
  await expect(page.getByText(/书源管理（3）/)).toBeVisible();
  await expect(page.getByText('源A')).toBeVisible();
  await expect(page.getByText('源A重复')).toHaveCount(0);

  // reload 后仍在（URL 导入真正写进了 IndexedDB）
  await page.reload();
  await expect(page.getByText(/书源管理（3）/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('源C')).toBeVisible();
});
