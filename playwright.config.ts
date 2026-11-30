// ============ Playwright E2E 配置 ============
// - testDir: tests/e2e
// - baseURL: http://localhost:4173（vite preview 生产构建预览）
// - webServer: `npx vite preview --port 4173`，reuseExistingServer=true（复用已有 preview）
// - globalSetup: spawn 本地 mock 书源站（tests/e2e/mock-site.mjs，端口 9814），写 pid 文件；
//   globalTeardown 按 pid 杀掉（跨 spec 只 spawn 一次）。
// - reporter: list（每条用例 PASS/FAIL 直出）
// - screenshot/trace: 仅失败时保留，便于回传失败现场

import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  fullyParallel: false, // 用例共享 IndexedDB 状态（导入书源后复用），串行执行
  workers: 1,
  retries: 0,
  reporter: [['list']],
  globalSetup: './tests/e2e/global-setup.ts',
  globalTeardown: './tests/e2e/global-teardown.ts',
  use: {
    baseURL: 'http://localhost:4173',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    viewport: { width: 480, height: 900 }, // 移动优先布局（MainLayout maxWidth 720）
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
