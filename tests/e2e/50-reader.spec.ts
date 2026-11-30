// ============ 用例 7/8：阅读器交互 + 进度记忆 ============
// 7. 从详情"开始阅读"进阅读器：正文渲染、目录抽屉跳第2章、点中央呼出菜单、
//    设置面板改字号/切配色生效、切 click 模式点击右区翻页、退出
// 8. 进度记忆：读到第2章退出 → 重进 /read/:bookKey → 自动在第2章

import { expect, test, type Page } from './fixtures/base';
import {
  ConsoleCollector,
  expectReaderContent,
  expectSourceVisible,
  exitReader,
  openReaderMenu,
  openReaderSettings,
  openTocDrawer,
  gotoHash,
  searchAndWaitResults,
  tapReaderCenter,
} from './helpers';

/** 目录抽屉跳章（呼出菜单 → 目录 → 点章 → 断言新章正文） */
async function jumpToChapter(page: Page, title: string, expectContent: RegExp): Promise<void> {
  await openReaderMenu(page);
  const drawer = await openTocDrawer(page);
  await drawer.getByText(title).first().click();
  await expect(drawer).toBeHidden({ timeout: 10_000 });
  // 等动画残留清退，避免下一次中央点击被 backdrop 吞掉
  await page.waitForTimeout(600);
  await expect(page.getByText(expectContent).first()).toBeVisible({ timeout: 30_000 });
}

/** 前置：搜索 → 详情 →（幂等）加书架 → 开始阅读 → 等正文。返回 URL 中编码后的 bookKey */
async function setupToReader(page: Page): Promise<string> {
  await expectSourceVisible(page, 'Mock测试源');
  await searchAndWaitResults(page, '剑');
  await page.locator('.MuiListItem-root').filter({ hasText: '剑来' }).first().click();
  await expect(page.getByRole('heading', { name: '剑来' }).first()).toBeVisible({ timeout: 30_000 });
  const addBtn = page.getByRole('button', { name: '加入书架' });
  if (await addBtn.isVisible().catch(() => false)) {
    await addBtn.click();
    await expect(page.getByRole('button', { name: '继续阅读' })).toBeVisible({ timeout: 10_000 });
  }
  await page.getByRole('button', { name: '继续阅读' }).click();
  await expect(page).toHaveURL(/#\/read\//);
  await expectReaderContent(page);
  return page.url().split('/read/')[1] ?? '';
}

test('阅读器：正文渲染、目录抽屉跳第2章、呼出菜单、设置面板、click 模式翻页', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  await setupToReader(page);

  // --- 1) 正文渲染（ruleContent 解析出两段） ---
  await expect(page.getByText('第一段正文').first()).toBeVisible();
  await expect(page.getByText('第二段正文').first()).toBeVisible();

  // --- 2) 目录抽屉：跳第 2 章 ---
  await jumpToChapter(page, '第二章 入山', /第二段正文（书1 章2）/);

  // --- 3) 点中央呼出菜单 + 顶栏书名 ---
  await openReaderMenu(page);
  await expect(page.getByText('剑来').first()).toBeVisible();

  // --- 4) 设置面板：改字号 + 切配色生效 ---
  await openReaderSettings(page);
  // 字号滑块 = 设置面板内的 slider（min=12 max=32 区分于底栏进度滑块 0..100）
  const fontSlider = page
    .getByRole('slider')
    .filter({ hasNot: page.locator('xpath=self::*[@aria-valuemin="0"]') })
    .first();
  const beforeFont = Number(await fontSlider.getAttribute('aria-valuenow'));
  await fontSlider.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const afterFont = Number(await fontSlider.getAttribute('aria-valuenow'));
  expect(afterFont).toBeGreaterThan(beforeFont);
  // 正文 fontSize 生效（.reader-content 的 computed fontSize 与滑块一致）
  const fontSize = await page
    .locator('.reader-content')
    .first()
    .evaluate((el) => getComputedStyle(el).fontSize);
  expect(Number(fontSize.replace('px', ''))).toBe(afterFont);
  // 切配色：点「夜间」色块（READ_PALETTES[4]，bg #121212）→ 阅读区背景变深色。
  // 直接 dispatch click：设置面板与底栏 hot 区重叠时常规 click 会被底栏拦截
  await page.locator('div[title="夜间"]').last().evaluate((el) => (el as HTMLElement).click());
  await page.waitForTimeout(300);
  const bg = await page
    .locator('.reader-scroll-hidden')
    .first()
    .evaluate((el) => {
      let cur: HTMLElement | null = el as HTMLElement;
      while (cur) {
        const c = getComputedStyle(cur).backgroundColor;
        if (c && c !== 'rgba(0, 0, 0, 0)') return c;
        cur = cur.parentElement;
      }
      return '';
    });
  expect(bg).toBe('rgb(18, 18, 18)');

  // --- 5) 切 click 模式 → 点右区翻页 ---
  const clickModeChip = page.locator('.MuiChip-root').filter({ hasText: '点击' }).first();
  await clickModeChip.evaluate((el) => (el as HTMLElement).click());
  // Chip selected 色生效 = click 模式已激活
  await expect(clickModeChip).toHaveClass(/MuiChip-colorPrimary/, { timeout: 5_000 });
  // 菜单开着时中央点击会被菜单层吞掉（仅 6s 无操作自动隐藏）——等自动隐藏
  await expect(page.getByRole('button', { name: '上一章' })).toBeHidden({ timeout: 10_000 });
  // 点击右区（>70% 宽）→ 翻页或切章（章内容 2 页内时右区点击会触发下一章）。
  // 两种响应都算 click 翻页语义生效：页内翻页 = scrollLeft 增大；章边界 = 切到下一章。
  const vp = page.viewportSize() ?? { width: 480, height: 900 };
  const pager = page.locator('.reader-scroll-hidden').first();
  const scrollBefore = await pager.evaluate((el) => el.scrollLeft);
  await page.mouse.click(Math.round(vp.width * 0.9), Math.round(vp.height / 2));
  await page.waitForTimeout(1200); // 平滑滚动/切章渲染等待
  const chapter3Visible = await page
    .getByText(/第一段正文（书1 章3）/)
    .first()
    .isVisible()
    .catch(() => false);
  if (chapter3Visible) {
    // 到章边界自动切到第 3 章：click 翻页语义成立
    expect(chapter3Visible).toBe(true);
  } else {
    const scrollAfter = await pager.evaluate((el) => el.scrollLeft);
    expect(
      scrollAfter,
      `点击右区应翻页（scrollLeft ${scrollBefore} → ${scrollAfter}）`,
    ).toBeGreaterThan(scrollBefore);
  }

  // --- 6) 退出（菜单顶栏返回按钮） ---
  await openReaderMenu(page);
  await exitReader(page);

  collector.dump(testInfo);
});

test('进度记忆：读到第2章退出 → 重进 /read/:bookKey → 自动在第2章', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  const bookKeyEnc = await setupToReader(page);
  expect(bookKeyEnc).toBeTruthy();

  // --- 读到第 2 章（目录抽屉跳章） ---
  await jumpToChapter(page, '第二章 入山', /第二段正文（书1 章2）/);

  // --- 退出（菜单 → 返回；finalSave 兜底存进度） ---
  await openReaderMenu(page);
  await exitReader(page);
  // 等 IndexedDB 写盘完成
  await page.waitForTimeout(1500);

  // --- 重进 /read/:bookKey（深链接直进）→ 自动恢复第 2 章 ---
  await gotoHash(page, `read/${bookKeyEnc}`);
  await expect(page.getByText(/第二段正文（书1 章2）/).first()).toBeVisible({ timeout: 30_000 });
  // 且不是第 1 章
  await expect(page.getByText(/第一段正文（书1 章1）/)).toBeHidden();

  collector.dump(testInfo);
});
