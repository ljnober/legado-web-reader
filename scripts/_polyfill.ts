// ============ 包 B 验证脚本运行时垫片（测试基建，非生产代码） ============
// 必须最先 import：在 src 模块求值前安装 indexedDB / localStorage / window 垫片。

import 'fake-indexeddb/auto';

// 最小 localStorage 实现（lw: 前缀逻辑由 @/types 承担，这里只提供存储语义）
const store = new Map<string, string>();
const ls = {
  getItem(k: string): string | null {
    return store.has(k) ? (store.get(k) as string) : null;
  },
  setItem(k: string, v: string): void {
    store.set(k, String(v));
  },
  removeItem(k: string): void {
    store.delete(k);
  },
  clear(): void {
    store.clear();
  },
  key(i: number): string | null {
    return [...store.keys()][i] ?? null;
  },
  get length(): number {
    return store.size;
  },
};
(globalThis as Record<string, unknown>).localStorage = ls;
(globalThis as Record<string, unknown>).window = globalThis; // logger 的 __LW_DEBUG 开关探测用
try {
  Object.defineProperty(globalThis, 'navigator', {
    value: { userAgent: 'node', language: 'zh-CN' },
    configurable: true,
  });
} catch {
  /* Node 22 已有 navigator 时忽略 */
}
