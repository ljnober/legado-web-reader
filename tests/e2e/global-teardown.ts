// ============ Playwright globalTeardown：按 pid 文件杀掉 mock 书源站 ============
// 仅当 pid 文件存在时才杀（globalSetup 复用外部已有服务时不写 pid，避免误杀）。

import { execSync } from 'node:child_process';
import { existsSync, rmSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PID_FILE = path.join(__dirname, '.mock-site.pid');

export default function globalTeardown(): void {
  if (!existsSync(PID_FILE)) {
    console.log('[global-teardown] 无 pid 文件，跳过 mock 站清理');
    return;
  }
  const pid = readFileSync(PID_FILE, 'utf8').trim();
  try {
    if (process.platform === 'win32') {
      // /T 连子进程树一起杀
      execSync(`taskkill /F /T /PID ${pid}`, { stdio: 'ignore' });
    } else {
      process.kill(Number(pid), 'SIGTERM');
    }
    console.log(`[global-teardown] mock 书源站（pid=${pid}）已终止`);
  } catch {
    console.log(`[global-teardown] mock 书源站（pid=${pid}）已不存在`);
  } finally {
    rmSync(PID_FILE, { force: true });
  }
}
