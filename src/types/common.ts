// ============ 通用类型与统一错误（冻结） ============

export const APP_NAME = '阅读 · Web';
export const APP_VERSION = '0.1.0';
export const DB_NAME = 'legado_web';
export const DB_VERSION = 1;
export const LS_PREFIX = 'lw:';

/** 统一错误类型：所有层抛出错误必须使用此类型 */
export interface AppError {
  kind: 'proxy' | 'rule' | 'parse' | 'storage';
  message: string;
  url?: string;
  sourceUrl?: string;
  cause?: unknown;
}

export function mkError(
  kind: AppError['kind'],
  message: string,
  extra?: Partial<Pick<AppError, 'url' | 'sourceUrl' | 'cause'>>,
): AppError {
  return { kind, message, ...extra };
}

/** 所有 Dexie 单条写入的结果 */
export type PutResult = { ok: true; id: string } | { ok: false; error: AppError };

/** localStorage 安全读写 */
export function lsGet(key: string, fallback: string): string {
  try {
    return localStorage.getItem(LS_PREFIX + key) ?? fallback;
  } catch {
    return fallback;
  }
}

/** 写入成功返回 true；配额满/隐私模式返回 false（不抛异常，调用方可据此降级） */
export function lsSet(key: string, value: string): boolean {
  try {
    localStorage.setItem(LS_PREFIX + key, value);
    return true;
  } catch {
    return false;
  }
}

export function lsGetJSON<T>(key: string, fallback: T): T {
  const raw = lsGet(key, '');
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function lsSetJSON<T>(key: string, value: T): boolean {
  return lsSet(key, JSON.stringify(value));
}

/** 全局日志约定：window.__LW_DEBUG 为 true 时输出 */
/* eslint-disable no-console */
export const logger = {
  debug(...args: unknown[]): void {
    if ((window as unknown as { __LW_DEBUG?: boolean }).__LW_DEBUG) console.debug('[lw]', ...args);
  },
  info(...args: unknown[]): void {
    console.info('[lw]', ...args);
  },
  warn(...args: unknown[]): void {
    console.warn('[lw]', ...args);
  },
  error(...args: unknown[]): void {
    console.error('[lw]', ...args);
  },
};

/** 将 unknown 抛出值规整为 AppError */
export function toAppError(e: unknown, kind: AppError['kind'] = 'rule'): AppError {
  if (e && typeof e === 'object' && 'kind' in e && 'message' in e) return e as AppError;
  return mkError(kind, e instanceof Error ? e.message : String(e), { cause: e });
}
