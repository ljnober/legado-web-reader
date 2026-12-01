// ============ 共享上下文 fixture：同一 worker 内所有用例共享 IndexedDB / localStorage ============
// Playwright 默认每个用例全新 BrowserContext（存储清空），无法模拟「同一用户的连续操作链」。
// 这里用 worker 级 context：workers:1 + spec 文件名数字前缀（字母序执行），
// 实现「导入书源 → 搜索 → 详情 → 阅读器 → 本地导入 → 持久化验证」的真实用户旅程。
// 每个用例拿全新 page（zustand 内存态清零、IndexedDB/localStorage 保留）≈ 一次 reload。

import { test as base, expect, type BrowserContext, type Page } from '@playwright/test';

interface WorkerFixtures {
  /** worker 级共享浏览器上下文（存储跨用例保留） */
  sharedContext: BrowserContext;
}

interface TestFixtures {
  /** 每用例新建的页面（内存态干净，存储共享） */
  page: Page;
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  sharedContext: [
    async ({ browser }, use) => {
      const context = await browser.newContext({
        viewport: { width: 480, height: 900 }, // 移动优先布局（MainLayout maxWidth 720）
        ignoreHTTPSErrors: true,
      });
      await use(context);
      await context.close();
    },
    { scope: 'worker' },
  ],
  page: async ({ sharedContext }, use) => {
    const page = await sharedContext.newPage();
    // 内置默认 Worker（workers.nober.cn）在直连失败时会兜底出网；
    // 共享用例链依赖本地 mock 站，统一就地 abort 该域名，保持测试密闭、不依赖真实外网。
    await page.route(/workers\.nober\.cn/, (route) => void route.abort());
    await use(page);
    await page.close();
  },
});

export { expect };
export type { Page };
