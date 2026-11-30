// ============ QA 临时脚本：fetchMode 直连优先行为差异 A/B 验证 ============
// 目的：为 fetchViaProxies 的 fetchMode 分支提供 E2E 用例之外的行为差异证据。
// 方法：Playwright 起【两个环境完全一致】的 context（均无 --disable-web-security），
//       唯一变量是 localStorage 预设 lw:fetchMode：
//         A（direct）：lw:fetchMode='direct' → 搜索请求只发直连，代理域名命中数必须为 0
//         B（auto，默认，不预设）：baidu 豁免探测被 abort → probe 失败 → 走代理链轮换，
//            代理域名命中数必须 >= 1
//       两个场景都在页面内真实跑一遍「导入 /nocors/ 书源 + 搜索」，用 page.route 拦截
//       baidu 探测与公共代理域名（就地 abort 保证密闭、不出真实外网），用 request
//       事件统计各目标命中数。断言只看「出网目标组合」，不看搜索成败（B 场景搜索
//       因代理全被 abort 而失败属预期，不影响行为差异结论）。
// 运行：node scripts/tmp-qa-fetchmode.mjs（需 4173 preview 与 9814 mock 站已就绪，
//       即 playwright 全量跑过之后的现场；脚本自身不起服务）
// 结论打印为 JSON 摘要；差异不符合预期时 process.exitCode=1。

import { chromium } from '@playwright/test';

const BASE = 'http://localhost:4173';
const MOCK = 'http://127.0.0.1:9814';
/** baidu 豁免探测目标（src/net/http.ts PROBE_URL） */
const PROBE_RE = /www\.baidu\.com/;
/** 直连优先断言覆盖的公共代理域名（与 90-real-net.spec.ts 同一正则 + 内置链 thingproxy） */
const PROXY_RE = /allorigins\.win|codetabs\.com|cors\.lol|corsproxy\.io|thingproxy\.freeboard\.io/;

/** /nocors/ 形态书源 JSON（与 90-real-net.spec.ts nocorsSourceJson 同构） */
function nocorsSourceJson() {
  return JSON.stringify([
    {
      bookSourceUrl: `${MOCK}/nocors`,
      bookSourceName: 'NoCors真实拓扑源',
      enabled: true,
      searchUrl: `${MOCK}/nocors/search?q={{key}}&page={{page}}`,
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
      ruleToc: { chapterList: '#toc-list li', chapterName: 'a@text', chapterUrl: 'a@href' },
      ruleContent: { content: '.mock-content@text' },
    },
  ]);
}

/**
 * 单场景执行：导入书源 + 搜索，返回出网目标命中统计。
 * fetchMode：null=不预设（auto 默认）；'direct'=预设直连优先。
 */
async function runScenario(browser, label, fetchMode) {
  const context = await browser.newContext({
    viewport: { width: 480, height: 900 },
    ignoreHTTPSErrors: true,
  });
  const page = await context.newPage();

  // A 场景：页面加载前预设 lw:fetchMode='direct'（裸字符串，对齐 settingsStore lsSet 实现）
  if (fetchMode) {
    await page.addInitScript((mode) => {
      window.localStorage.setItem('lw:fetchMode', mode);
    }, fetchMode);
  }

  // 密闭：baidu 探测与全部公共代理域名就地 abort（不出真实外网）
  await page.route(PROBE_RE, (route) => void route.abort());
  await page.route(PROXY_RE, (route) => void route.abort());

  // 出网命中计数：request 事件在请求发出即触发（后续失败不影响计数）
  const hits = { baidu: 0, proxy: 0, nocorsDirect: 0 };
  page.on('request', (req) => {
    const url = req.url();
    if (PROBE_RE.test(url)) hits.baidu += 1;
    if (PROXY_RE.test(url)) hits.proxy += 1;
    if (url.includes('/nocors/')) hits.nocorsDirect += 1;
  });

  // 导入 /nocors/ 书源（真实 UI 流程：#/sources 导入对话框 → 粘贴文本 Tab）
  await page.goto(`${BASE}/#/sources`);
  await page.locator('#root *').first().waitFor({ state: 'visible' });
  await page.getByText('导入', { exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible' });
  await dialog.getByRole('tab', { name: '粘贴文本' }).click();
  await dialog.getByLabel('书源 JSON 文本').fill(nocorsSourceJson());
  await dialog.getByRole('button', { name: '导入', exact: true }).click();
  await dialog.getByText('成功导入 1 个书源').waitFor({ state: 'visible', timeout: 15000 });
  await dialog.getByRole('button', { name: '关闭' }).click();
  await dialog.waitFor({ state: 'hidden' });

  // 搜索「剑」（触发 fetchViaProxies → /nocors/search）
  await page.goto(`${BASE}/#/search`);
  const input = page.getByPlaceholder('搜索书名 / 作者');
  await input.waitFor({ state: 'visible' });
  await input.fill('剑');
  await input.press('Enter');
  // 等单源搜索结束（成功或失败均计入 done，见 searchStore）
  await page.getByText(/已完成 1\/1 个源/).first().waitFor({ state: 'visible', timeout: 30000 });

  const result = { label, fetchMode: fetchMode ?? 'auto(默认)', ...hits };
  console.log(`[scenario] ${JSON.stringify(result)}`);
  await context.close();
  return result;
}

async function main() {
  const browser = await chromium.launch();
  let a;
  let b;
  try {
    // A：lw:fetchMode='direct' → 只允许直连，代理命中必须为 0
    a = await runScenario(browser, 'A-direct', 'direct');
    // B：不预设（默认 auto）→ baidu 探测失败后按代理链轮换，代理命中必须 >= 1
    b = await runScenario(browser, 'B-auto-default', null);

    const okA = a.proxy === 0 && a.nocorsDirect >= 1;
    const okB = b.proxy >= 1;
    console.log('---- 行为差异结论 ----');
    console.log(
      `A(direct): 代理命中=${a.proxy} 直连/nocors命中=${a.nocorsDirect} baidu探测=${a.baidu} → ${okA ? '符合预期(只直连不碰代理)' : '不符合预期'}`,
    );
    console.log(
      `B(auto):   代理命中=${b.proxy} 直连/nocors命中=${b.nocorsDirect} baidu探测=${b.baidu} → ${okB ? '符合预期(探测失败后轮换代理链)' : '不符合预期'}`,
    );
    if (!okA || !okB) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error('[tmp-qa-fetchmode] 执行失败:', e);
  process.exitCode = 1;
});
