// ============ Playwright globalSetup：spawn 本地 mock 书源站（端口 9814）+ dist 保障重建 ============
// - 若 dist/ 不存在则执行 vite build（webServer 的 vite preview 需要 dist）
// - spawn tests/e2e/mock-site.mjs（detached），写 pid 到 tests/e2e/.mock-site.pid
//   供 globalTeardown 杀进程；若 9814 已有服务（健康检查通过）则复用不再 spawn。

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
export const MOCK_PID_FILE = path.join(__dirname, '.mock-site.pid');
export const MOCK_SITE_URL = 'http://127.0.0.1:9814';

/** 轮询 mock 站健康检查 */
async function waitHealthy(url: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/healthz`);
      if (res.ok) return true;
    } catch {
      // 未就绪，继续等
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

export default async function globalSetup(): Promise<void> {
  // 0) dist 保障：不存在则现场构建（复用已有 preview 时 dist 通常已就绪）
  if (!existsSync(path.join(PROJECT_ROOT, 'dist', 'index.html'))) {
    console.log('[global-setup] dist/ 不存在，执行 npx vite build ...');
    const build = spawn('npx', ['vite', 'build'], {
      cwd: PROJECT_ROOT,
      stdio: 'inherit',
      shell: true,
    });
    await new Promise<void>((resolve, reject) => {
      build.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`vite build 失败: ${code}`))));
    });
  }

  // 1) 9814 已有服务 → 复用（不 spawn、不写 pid 文件，teardown 不会误杀外部进程）
  const reuse = await waitHealthy(MOCK_SITE_URL, 1500);
  if (reuse) {
    console.log('[global-setup] mock 书源站已在 9814 运行，复用');
    return;
  }

  // 2) spawn mock 站（detached：teardown 用 taskkill /T 杀进程树）
  const child = spawn(process.execPath, [path.join(__dirname, 'mock-site.mjs')], {
    cwd: PROJECT_ROOT,
    stdio: 'ignore',
    detached: true,
    env: { ...process.env, MOCK_SITE_PORT: '9814' },
  });
  if (typeof child.pid !== 'number') {
    throw new Error('[global-setup] mock 书源站 spawn 失败（无 pid）');
  }
  mkdirSync(path.dirname(MOCK_PID_FILE), { recursive: true });
  writeFileSync(MOCK_PID_FILE, String(child.pid), 'utf8');
  console.log(`[global-setup] mock 书源站已启动 pid=${child.pid}`);

  // 3) 等健康检查通过
  const ok = await waitHealthy(MOCK_SITE_URL, 10_000);
  if (!ok) {
    throw new Error('[global-setup] mock 书源站健康检查超时（10s）');
  }
  console.log('[global-setup] mock 书源站就绪');
}
