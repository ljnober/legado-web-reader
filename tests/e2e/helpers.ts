// ============ E2E 公共操作封装 ============
// - ConsoleCollector：每用例收集 page console / pageerror，失败时 dump 全部输出
// - 导入书源（粘贴文本 Tab 真实 UI 流程）+ 等书源出现
// - 搜索并等首条结果（30s 超时，用户报障场景专用宽松等待）
// - 阅读器公共操作：等正文、点中央呼出菜单、打开目录抽屉跳章等

import { expect, type Page, type TestInfo } from '@playwright/test';

/** 本地 mock 书源站地址（mock-site.mjs） */
export const MOCK_SITE = 'http://127.0.0.1:9814';

/** 书源 JSON 文本（旧版扁平字段，项目 normalizeSource 兼容）——与 fixtures/mock-source.json 同内容 */
export const MOCK_SOURCE_JSON = JSON.stringify([
  {
    bookSourceUrl: MOCK_SITE,
    bookSourceName: 'Mock测试源',
    enabled: true,
    searchUrl: `${MOCK_SITE}/search?q={{key}}&page={{page}}`,
    ruleSearch: {
      bookList: '$.data.list[*]',
      name: '$.name',
      author: '$.author',
      bookUrl: '$.bookUrl',
      coverUrl: '$.cover',
      lastChapter: '$.last',
      intro: '$.intro',
    },
    ruleBookInfo: {
      name: '$.name',
      author: '$.author',
      intro: '$.intro',
      coverUrl: '$.cover',
      tocUrl: '$.tocUrl',
    },
    ruleToc: {
      chapterList: '#toc-list li',
      chapterName: 'a@text',
      chapterUrl: 'a@href',
    },
    ruleContent: {
      // .mock-content@text：src bug 双绕行 —— ① #id 选择器会被 applyRegexPost 的 #pattern#
      // 过滤正则误伤（正文被判空）；② @html 取 innerHTML 后 postProcessText 对裸 <p> 片段
      // 去标签时 linkedom 解析畸形。用 class 选择器 + @text 完整绕开（详见测试报告）
      content: '.mock-content@text',
    },
  },
]);

/** console/pageerror/requestfailed 收集器：失败时 dump 全部输出 */
export class ConsoleCollector {
  readonly logs: string[] = [];

  attach(page: Page): void {
    page.on('console', (msg) => {
      this.logs.push(`[console.${msg.type()}] ${msg.text()}`);
    });
    page.on('pageerror', (err) => {
      this.logs.push(`[pageerror] ${err.message}`);
    });
    page.on('requestfailed', (req) => {
      this.logs.push(`[requestfailed] ${req.method()} ${req.url()} :: ${req.failure()?.errorText ?? ''}`);
    });
  }

  dump(testInfo: TestInfo): void {
    if (this.logs.length === 0) return;
    const text = ['---- page console 输出 ----', ...this.logs, '---- end ----'].join('\n');
    // attach 为附加输出，不影响用例状态
    void testInfo.attach('page-console.txt', { body: text, contentType: 'text/plain' });
    console.log(text);
  }
}

/** 前进到指定 hash 路由（如 #/sources）并等渲染稳定 */
export async function gotoHash(page: Page, hash: string): Promise<void> {
  const route = hash.replace(/^#\/?/, '').replace(/^\//, '');
  await page.goto(`/#/${route}`);
  await expect(page.locator('#root *').first()).toBeVisible();
}

/** 通过 #/sources 导入对话框「粘贴文本」Tab 导入书源（真实 UI 流程） */
export async function importSourceViaUi(page: Page, jsonText: string): Promise<void> {
  await gotoHash(page, 'sources');
  // 打开导入对话框（Appbar 右上「导入」）
  await page.getByText('导入', { exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // 切「粘贴文本」Tab 并填入 JSON
  await dialog.getByRole('tab', { name: '粘贴文本' }).click();
  await dialog.getByLabel('书源 JSON 文本').fill(jsonText);
  // 点导入，等成功提示
  await dialog.getByRole('button', { name: '导入', exact: true }).click();
  await expect(dialog.getByText('成功导入 1 个书源')).toBeVisible({ timeout: 15_000 });
  await dialog.getByRole('button', { name: '关闭' }).click();
  await expect(dialog).toBeHidden();
  // src bug 已修复（包 A detail/toc/content 改为从 sourceStore 取书源），不再需要 LS 镜像绕行
}

/**
 * 旧版遗留辅助：把书源镜像写入 localStorage['lw:sources']。
 *
 * ⚠️ 该绕行已随 src bug 修复而废弃——包 A 的 detail/toc/content 改为从 sourceStore
 * （内存 state + IndexedDB 持久化）取书源，不再读 localStorage。
 * 保留函数仅为兼容可能引用它的旧用例签名，不再被 importSourceViaUi 调用。
 */
export async function mirrorSourcesToLegacyLS(page: Page, jsonText: string): Promise<void> {
  await page.evaluate((text) => {
    const normalize = (raw: Record<string, unknown>): Record<string, unknown> => {
      const out: Record<string, unknown> = {};
      for (const k of [
        'bookSourceUrl', 'bookSourceName', 'bookSourceGroup', 'customOrder',
        'enabled', 'enabledExplore', 'headerMap', 'searchUrl', 'exploreUrl',
      ]) {
        if (raw[k] !== undefined) out[k] = raw[k];
      }
      const nested = (raw['rule'] ?? {}) as Record<string, unknown>;
      out['rule'] = {
        search: nested['search'] ?? raw['ruleSearch'],
        bookInfo: nested['bookInfo'] ?? raw['ruleBookInfo'],
        toc: nested['toc'] ?? raw['ruleToc'],
        content: nested['content'] ?? raw['ruleContent'],
      };
      return out;
    };
    const parsed = (JSON.parse(text) as Record<string, unknown>[]).map(normalize);
    localStorage.setItem('lw:sources', JSON.stringify(parsed));
  }, jsonText);
}

/** 删除书源时同步清理 localStorage 旧主存储镜像 */
export async function removeSourceFromLegacyLS(page: Page, sourceUrl: string): Promise<void> {
  await page.evaluate((url) => {
    try {
      const list = JSON.parse(localStorage.getItem('lw:sources') ?? '[]') as { bookSourceUrl?: string }[];
      localStorage.setItem(
        'lw:sources',
        JSON.stringify(list.filter((s) => s.bookSourceUrl !== url)),
      );
    } catch {
      /* 忽略 */
    }
  }, sourceUrl);
}

/** 等书源出现在 #/sources 列表 */
export async function expectSourceVisible(page: Page, name: string): Promise<void> {
  await gotoHash(page, 'sources');
  await expect(page.getByText(name).first()).toBeVisible({ timeout: 15_000 });
}

/** 等书源列表完全为空（删除后断言用） */
export async function expectSourceGone(page: Page, name: string): Promise<void> {
  await gotoHash(page, 'sources');
  await expect(page.getByText(name).first()).toBeHidden({ timeout: 15_000 });
}

/** 跳到搜索页并提交关键字，等待结果卡片流式出现（30s 宽松超时 = 用户报障场景） */
export async function searchAndWaitResults(page: Page, keyword: string): Promise<void> {
  await gotoHash(page, 'search');
  const input = page.getByPlaceholder('搜索书名 / 作者');
  await expect(input).toBeVisible();
  await input.fill(keyword);
  await input.press('Enter');
  await page.getByText('剑来').first().waitFor({ state: 'visible', timeout: 30_000 });
}

/** 阅读页：等正文渲染完成（含"第一段正文"） */
export async function expectReaderContent(page: Page): Promise<void> {
  await expect(page.getByText('第一段正文').first()).toBeVisible({ timeout: 30_000 });
}

/** 阅读页：点视口中央呼出/收起菜单（tapZoneOf: 中央 0.3~0.7 区域） */
export async function tapReaderCenter(page: Page): Promise<void> {
  const vp = page.viewportSize() ?? { width: 480, height: 900 };
  await page.mouse.click(Math.round(vp.width / 2), Math.round(vp.height / 2));
}

/**
 * 阅读页：呼出菜单（带重试：抽屉/动画残留的 backdrop 可能吞掉首次点击）。
 * 成功标志 = 底栏「上一章」按钮可见。
 */
export async function openReaderMenu(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await tapReaderCenter(page);
    const shown = await page
      .getByRole('button', { name: '上一章' })
      .isVisible()
      .catch(() => false);
    if (shown) return;
    await page.waitForTimeout(600);
  }
  await waitReaderMenu(page); // 最终兜底断言（失败即用例失败）
}

/** 阅读页：等菜单层出现（底栏含「上一章」按钮） */
export async function waitReaderMenu(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: '上一章' })).toBeVisible({ timeout: 5_000 });
}

/** 阅读页：等菜单隐藏（6s 自动隐藏或手动关闭后） */
export async function waitMenuHidden(page: Page): Promise<void> {
  await expect(page.getByRole('button', { name: '上一章' })).toBeHidden({ timeout: 8_000 });
}

/**
 * 阅读页菜单底栏（按钮行）定位器。
 * 结构：外层底栏容器（滑块 + 按钮行），内层按钮行 = [目录][上一章][下一章][设置] 恰 4 个 button。
 * 用「含上一章+下一章 且不含 % 文本（排除滑块行）且按钮数=4」锁定最内层按钮行。
 */
export function readerMenuBottomBar(page: Page) {
  const row = page
    .locator('div')
    .filter({ has: page.getByRole('button', { name: '上一章' }) })
    .filter({ has: page.getByRole('button', { name: '下一章' }) })
    .filter({ hasNotText: '%' });
  return row.filter({ has: page.locator('button').nth(3) }).last();
}

/**
 * 阅读页：打开目录抽屉（菜单必须已打开），返回抽屉定位器。
 * 目录按钮 = 按钮行第一个 IconButton。
 */
export async function openTocDrawer(page: Page) {
  await readerMenuBottomBar(page).locator('button').first().click();
  const drawer = page.locator('.MuiDrawer-root');
  await expect(drawer).toBeVisible();
  return drawer;
}

/** 阅读页：打开设置面板（菜单必须已打开）。设置按钮 = 按钮行最后一个 IconButton。 */
export async function openReaderSettings(page: Page): Promise<void> {
  await readerMenuBottomBar(page).locator('button').last().click();
  await expect(page.getByText('背景')).toBeVisible({ timeout: 5_000 });
}

/** 阅读页：菜单顶栏「返回」按钮（banner 内第一个 button） */
export async function exitReader(page: Page): Promise<void> {
  await page.getByRole('banner').getByRole('button').first().click();
  await expect(page).not.toHaveURL(/#\/read\//);
}

/** 书架页：等书籍卡片出现（按书名） */
export async function expectShelfCard(page: Page, bookName: string): Promise<void> {
  await gotoHash(page, 'shelf');
  await expect(page.getByText(bookName).first()).toBeVisible({ timeout: 15_000 });
}
