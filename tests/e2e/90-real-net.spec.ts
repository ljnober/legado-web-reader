// ============ 用例 13/14/15：真实网络拓扑（无 CORS 书源站）============
// 背景：既有 14 条 E2E 全部打在带 Access-Control-Allow-Origin:* 的 mock 站上，
// 永远测的是"直连可达"的理想环境；真实书源站全部无 CORS 头，浏览器直连必被拦。
// 90-real-net 用 /nocors/ 路由族（响应无任何 Access-Control-* 头，OPTIONS 预检 405）
// 把真实拓扑补进 E2E：
//   13. 默认上下文（无豁免）→ 导入 /nocors/ 书源搜索 → 拿不到结果 + requestfailed = CORS 拦截
//       （复现"E2E 全绿但真实环境不可用"的根因；探测/代理出网全部就地 abort 保持密闭）
//   14. 独立浏览器实例 --disable-web-security（模拟 CORS 豁免扩展）+ fetchMode=direct
//       → 同一链路全通（与用户真实形态一致：扩展豁免 + 直连优先）
//   15. 豁免实例 + lw:fetchMode=direct → 四个公共代理域名拦截计数为 0（直连优先不碰死代理）
// 13 走默认浏览器实例（新 context 全新存储），14/15 走 describe 内独立豁免 browser 实例。

import { expect, test as baseTest, type Browser, type BrowserContext, type Page, type Route } from '@playwright/test';
import {
  ConsoleCollector,
  MOCK_SITE,
  expectSourceVisible,
  expectReaderContent,
  gotoHash,
  importSourceViaUi,
  searchAndWaitResults,
} from './helpers';

/** 豁免浏览器 launch 参数：等价 CORS 豁免扩展的放行效果（launch 级参数，须独立 browser 实例） */
const EXEMPT_LAUNCH_ARGS = ['--disable-web-security'];

/**
 * fetchMode 直连优先的 LS 预设（对齐 settingsStore 实测实现）：
 * - 键：LS_FETCH_MODE_KEY='fetchMode' + LS_PREFIX='lw:' → 'lw:fetchMode'
 * - 值：lsSet 原样字符串存储（src/types/common.ts setItem 直存，无 JSON 序列化）→ 裸字符串 'direct'
 * - 模块加载时 initialFetchMode() 读 LS 初始值，页面加载前预设即生效，无需操作 UI
 */
const FETCH_MODE_DIRECT_LS = { key: 'lw:fetchMode', value: 'direct' } as const;

/** 直连优先断言覆盖的四个公共代理域名（契约指定：fetchViaProxies 代理链轮换的出网目标） */
const PUBLIC_PROXY_DOMAIN_RE = /allorigins\.win|codetabs\.com|cors\.lol|corsproxy\.io/;

/**
 * 用例 13 专用：无豁免环境的出网拦截（保持用例密闭，不跑真实外网）。
 * fetchMode 默认 'auto' → fetchViaProxies 会先探测 https://www.baidu.com/（豁免探测，
 * 真实外网且防火墙下最长挂 5s），失败后按代理链轮换（内置链含 thingproxy.freeboard.io，
 * 不在四域名正则内）。两者全部就地 abort：瞬时失败、零外网依赖，
 * 且不改变"直连被 CORS 拦截"这一被测事实。
 */
function blockExternalNetwork(page: Page): void {
  void page.route(/www\.baidu\.com/, (route: Route) => void route.abort());
  void page.route(/allorigins\.win|codetabs\.com|cors\.lol|corsproxy\.io|thingproxy\.freeboard\.io/, (route: Route) => void route.abort());
}

/**
 * 用例 15 专用：对四个公共代理域名的请求就地 abort 并计数。
 * 计数即"碰没碰公共代理"的断言依据（fetchMode=direct 时必须为 0；
 * fetchMode=direct 在 fetchViaProxies 内短路为仅直连，探测与代理链均不触发）。
 */
function countPublicProxyHits(page: Page): { count: () => number } {
  const state = { n: 0 };
  void page.route(PUBLIC_PROXY_DOMAIN_RE, (route: Route) => {
    state.n += 1;
    void route.abort();
  });
  return { count: () => state.n };
}

/** 在页面加载前预设 lw:fetchMode='direct'（裸字符串，见 FETCH_MODE_DIRECT_LS 注释） */
async function presetFetchModeDirect(page: Page): Promise<void> {
  await page.addInitScript(({ key, value }) => {
    window.localStorage.setItem(key, value);
  }, FETCH_MODE_DIRECT_LS);
}

/** /nocors/ 形态书源 JSON（rule 与 fixtures/mock-source.json 同构，仅 searchUrl/bookSourceUrl 前缀不同） */
function nocorsSourceJson(): string {
  return JSON.stringify([
    {
      bookSourceUrl: `${MOCK_SITE}/nocors`,
      bookSourceName: 'NoCors真实拓扑源',
      enabled: true,
      searchUrl: `${MOCK_SITE}/nocors/search?q={{key}}&page={{page}}`,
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
        content: '.mock-content@text',
      },
    },
  ]);
}

/** 等搜索完成：单源搜索结束的进度文案（onSourceError 也计入 done，见 searchStore） */
async function waitSearchSettled(page: Page): Promise<void> {
  await expect(page.getByText(/已完成 1\/1 个源/).first()).toBeVisible({ timeout: 30_000 });
}

/** 在指定豁免 context 中导入 /nocors/ 书源（真实 UI 粘贴文本流程），返回操作页 */
async function importNocorsSource(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await importSourceViaUi(page, nocorsSourceJson());
  await expectSourceVisible(page, 'NoCors真实拓扑源');
  return page;
}

// ============ 用例 13：默认上下文（无豁免）—— 复现真实断链 ============
baseTest('真实拓扑-无豁免：/nocors/ 书源搜索必失败（requestfailed=CORS 拦截 且零结果）', async ({ page }, testInfo) => {
  const collector = new ConsoleCollector();
  collector.attach(page);

  // 无豁免时 fetchMode 默认 auto：直连失败 → baidu 豁免探测 → 代理链轮换。
  // 探测/代理出网就地 abort：免真实外网依赖（瞬时失败），不改变被测的 CORS 拦截事实
  blockExternalNetwork(page);

  // 导入指向 /nocors/ 的书源（真实 UI 流程）
  await importSourceViaUi(page, nocorsSourceJson());
  await expectSourceVisible(page, 'NoCors真实拓扑源');

  // 捕获跨域 fetch 失败（无 CORS 头 → fetch 抛 TypeError: Failed to fetch）
  const fetchFailures: string[] = [];
  page.on('requestfailed', (req) => {
    fetchFailures.push(`${req.method()} ${req.url()} :: ${req.failure()?.errorText ?? ''}`);
  });

  // --- 搜索（触发 /nocors/search 跨域请求） ---
  await gotoHash(page, 'search');
  const input = page.getByPlaceholder('搜索书名 / 作者');
  await expect(input).toBeVisible();
  await expect(page.getByText(/将在 1 个启用书源中并发搜索/)).toBeVisible();
  await input.fill('剑');
  await input.press('Enter');

  // --- 断言 1：搜索流程结束（失败也计入 done → "已完成 1/1 个源"；total 保持 1，不渲染"没有结果"空态） ---
  await waitSearchSettled(page);

  // --- 断言 2：结果区为空（若请求可达，"剑"应命中 2 本；结果卡片必须为 0） ---
  await expect(page.locator('.MuiListItem-root').filter({ hasText: '剑来' })).toHaveCount(0);

  // --- 断言 3：页面捕获到对 /nocors/ 的 fetch 失败（浏览器 CORS 拦截的直接证据） ---
  const nocorsFailure = fetchFailures.find((f) => f.includes('/nocors/'));
  expect(
    nocorsFailure,
    `/nocors/ 搜索请求未被浏览器拦截（requestfailed 记录：\n${fetchFailures.join('\n')}）`,
  ).toBeTruthy();
  // CORS 拦截的失败文本为 net::ERR_FAILED（fetch 层面即 TypeError: Failed to fetch）
  expect(nocorsFailure).toContain('net::ERR_FAILED');

  collector.dump(testInfo);
});

// ============ 用例 14/15：独立豁免浏览器实例（--disable-web-security）============
baseTest.describe('真实拓扑-豁免（--disable-web-security 独立 browser 实例）', () => {
  let exemptBrowser: Browser;
  let exemptContext: BrowserContext;

  baseTest.beforeAll(async ({ browser }) => {
    // 独立 browser 实例（--disable-web-security 是 launch 级参数，不能只开新 context）
    exemptBrowser = await browser.browserType().launch({ args: EXEMPT_LAUNCH_ARGS });
    exemptContext = await exemptBrowser.newContext({
      viewport: { width: 480, height: 900 },
      ignoreHTTPSErrors: true,
    });
  });

  baseTest.afterAll(async () => {
    await exemptContext?.close();
    await exemptBrowser?.close();
  });

  // --- 用例 14：豁免后全链路（导入 → 搜索 → 详情 → 进书 → 正文上屏） ---
  baseTest('真实拓扑-豁免：/nocors/ 书源搜索出结果、进书读到正文（全链路可用）', async ({}, testInfo) => {
    const collector = new ConsoleCollector();
    // 预设 lw:fetchMode='direct'：豁免实例内 auto 模式会探测 baidu.com（真实外网不密闭），
    // direct 短路跳过探测且与用户真实形态一致（扩展豁免 + 设置页推荐的直连优先）
    const page14 = await exemptContext.newPage();
    await presetFetchModeDirect(page14);
    await importSourceViaUi(page14, nocorsSourceJson());
    await expectSourceVisible(page14, 'NoCors真实拓扑源');
    collector.attach(page14);

    // 豁免实例内跨域 fetch 不被拦（无 CORS 头请求应正常到达 mock 站）
    const fetchFailures: string[] = [];
    page14.on('requestfailed', (req) => {
      fetchFailures.push(`${req.method()} ${req.url()} :: ${req.failure()?.errorText ?? ''}`);
    });

    // --- 搜索：结果卡片出现（直连 /nocors/search 成功） ---
    await searchAndWaitResults(page14, '剑');

    // --- 进详情（bookUrl 指向 /nocors/book/1，nocors 数据内链全链路一致） ---
    await page14.locator('.MuiListItem-root').filter({ hasText: '剑来' }).first().click();
    await expect(page14).toHaveURL(/#\/detail\//);
    await expect(page14.getByRole('heading', { name: '剑来' }).first()).toBeVisible({ timeout: 30_000 });

    // --- 加书架（幂等，50-reader setupToReader 同款流程） + 进阅读器 ---
    const addBtn = page14.getByRole('button', { name: '加入书架' });
    if (await addBtn.isVisible().catch(() => false)) {
      await addBtn.click();
      await expect(page14.getByRole('button', { name: '继续阅读' })).toBeVisible({ timeout: 10_000 });
    }
    await page14.getByRole('button', { name: '继续阅读' }).click();
    await expect(page14).toHaveURL(/#\/read\//);

    // --- 正文上屏（toc → /nocors/content/1/1 → ruleContent 解析成功） ---
    await expectReaderContent(page14);

    // 豁免实例内不应有对 /nocors/ 的请求失败
    const nocorsFailures = fetchFailures.filter((f) => f.includes('/nocors/'));
    expect(nocorsFailures, `豁免实例不应有 /nocors/ 请求失败：\n${nocorsFailures.join('\n')}`).toEqual([]);

    collector.dump(testInfo);
    await page14.close();
  });

  // --- 用例 15：直连优先不碰死代理（lw:fetchMode=direct） ---
  baseTest('真实拓扑-豁免：fetchMode=direct 搜索成功且四个公共代理域名拦截计数为 0', async ({}, testInfo) => {
    const collector = new ConsoleCollector();
    // 新 page：与用例 14 共享豁免 context（书源已在 IndexedDB，跨 page 保留）
    const page = await exemptContext.newPage();
    collector.attach(page);

    // 预设 lw:fetchMode='direct'（裸字符串存储，页面加载前生效，绕开 UI 直测网络层行为）
    await presetFetchModeDirect(page);

    // 四个公共代理域名拦截计数器（fetchViaProxies 若走代理链必被拦下并计数）
    const proxyCounter = countPublicProxyHits(page);

    // 触发一次 /nocors/ 搜索
    await searchAndWaitResults(page, '剑');

    // --- 断言 1：搜索成功（结果卡片出现） ---
    await expect(page.locator('.MuiListItem-root').filter({ hasText: '剑来' }).first()).toBeVisible({ timeout: 15_000 });

    // --- 断言 2：四个公共代理域名拦截计数为 0（fetchMode=direct 短路为仅直连，不轮换代理链） ---
    expect(
      proxyCounter.count(),
      'fetchMode=direct 时不应有任何公共代理域名请求（allorigins.win/codetabs.com/cors.lol/corsproxy.io）',
    ).toBe(0);

    collector.dump(testInfo);
  });
});
