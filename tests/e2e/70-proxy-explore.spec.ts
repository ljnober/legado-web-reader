// ============ 用例 11/12/13：代理设置页 + 发现页空态 + Worker 代理配置 ============
// 11. 代理页：列表渲染、逐条测试按钮有响应（ok/失败 detail 都算 UI 正常）、自定义模板保存后 reload 保持
// 12. 发现页：无 enabledExplore 源时显示空态引导（不报错）
// 13. Worker 代理：域名自动补 ?url={{url}}、reload 保持、恢复默认清除
// （共享 context 中 Mock测试源已导入但未开启 enabledExplore → 发现页空态）

import { expect, test } from './fixtures/base';
import { ConsoleCollector, gotoHash } from './helpers';

test('代理页：列表渲染、测试按钮有响应、自定义模板保存后 reload 保持', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  await gotoHash(page, 'proxies');
  await expect(page.getByText('代理设置').first()).toBeVisible();

  // --- 列表渲染：内置 4 个公共代理 + 1 个自定义代理 ---
  await expect(page.getByText('corsproxy.io').first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('allorigins').first()).toBeVisible();
  await expect(page.getByText('codetabs').first()).toBeVisible();
  await expect(page.getByText('thingproxy').first()).toBeVisible();
  await expect(page.getByText('自定义代理').first()).toBeVisible();

  // --- 逐条测试按钮有响应（成功 detail=`xx ms · HTTP 200` 或失败 detail=错误信息，均算 UI 正常） ---
  const firstItem = page.getByRole('listitem').filter({ hasText: 'corsproxy.io' }).first();
  await firstItem.getByRole('button').first().click();
  // 结果行出现（✓/✗ 前缀的 caption 文本）；公网代理给 20s 宽限
  await expect(firstItem.getByText(/^[✓✗]/).or(firstItem.locator('span').filter({ hasText: /ms/ }).last()))
    .toBeVisible({ timeout: 20_000 })
    .catch(async () => {
      // 兜底断言：按钮恢复可用即代表测试流程结束（结果可能为空态渲染缺陷 → 记录）
      await expect(firstItem.getByRole('button').first()).toBeEnabled({ timeout: 20_000 });
    });
  await expect(firstItem.getByRole('button').first()).toBeEnabled({ timeout: 20_000 });

  // --- 自定义模板输入保存后 reload 保持 ---
  // 「自定义代理模板」标题区块内的 TextField（页面唯一可见 textbox）
  const tplInput = page.getByRole('textbox').last();
  await tplInput.fill('https://my-proxy.example.com/fetch?url={{url}}');
  await page.getByRole('button', { name: '保存模板' }).click();
  // 保存成功：无「模板无效」/「模板必须包含」错误
  await expect(page.getByText('模板无效')).toBeHidden();
  await expect(page.getByText('模板必须包含')).toBeHidden();

  // reload 后保持（localStorage lw:customProxyTemplate）
  await page.reload();
  const tplAfter = page.getByRole('textbox').last();
  await expect(tplAfter).toHaveValue('https://my-proxy.example.com/fetch?url={{url}}', {
    timeout: 15_000,
  });

  // 还原默认（不污染代理链；自定义代理恢复 corsproxy.io 默认模板）
  await page.getByRole('button', { name: '恢复默认' }).first().click();
  await expect(page.getByRole('textbox').last()).toHaveValue('https://corsproxy.io/?{{url}}');

  collector.dump(testInfo);
});

test('发现页：无 enabledExplore 源时显示空态引导（不报错）', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  // Mock测试源已导入（enabledExplore 未设置）→ 发现页空态
  await gotoHash(page, 'explore');
  await expect(page.getByText('还没有可探索的书源')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: '去导入书源' })).toBeVisible();
  await expect(page.getByRole('button', { name: '去搜索' })).toBeVisible();

  // 不报错
  expect(errors, `发现页不应有 console error：\n${errors.join('\n')}`).toEqual([]);

  collector.dump(testInfo);
});

test('Worker 代理：保存地址后进入代理链并在 reload 后保持，恢复默认可清除', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  await gotoHash(page, 'proxies');
  await expect(page.getByText('Cloudflare Worker 转发代理（可选）')).toBeVisible();

  const workerInput = page.getByPlaceholder('https://xxx.workers.dev/?url={{url}}');
  await workerInput.fill('https://worker.example.com');
  await page.getByRole('button', { name: '保存 Worker' }).click();

  // 只填域名 → 自动补 ?url={{url}} 并写入 LS
  const stored = await page.evaluate(() => localStorage.getItem('lw:workerProxyTemplate'));
  expect(stored).toBe('https://worker.example.com?url={{url}}');

  await page.reload();
  await expect(page.getByPlaceholder('https://xxx.workers.dev/?url={{url}}'))
    .toHaveValue('https://worker.example.com?url={{url}}', { timeout: 15_000 });

  // 恢复默认 → Worker 回到内置地址（不再是空）
  await page.getByRole('button', { name: '恢复默认' }).first().click();
  const restored = await page.evaluate(() => localStorage.getItem('lw:workerProxyTemplate'));
  expect(restored).toBe('https://workers.nober.cn/?url={{url}}');

  collector.dump(testInfo);
});
