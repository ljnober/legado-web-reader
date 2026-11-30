// ============ JSONPath 求值器（jsonpath-plus 包装） ============
import { JSONPath } from 'jsonpath-plus';
import { mkError } from '@/types';

/**
 * JSONPath 查询：返回原始值数组（对象/数组/字符串混合，由调用方扁平化）。
 * 抛错统一包成 AppError(kind='rule')。
 */
export function jsonPathQueryRaw(obj: unknown, path: string): unknown[] {
  const p = String(path ?? '').trim();
  if (!p) throw mkError('rule', '空 JSONPath 表达式');
  try {
    const res = JSONPath({ path: p, json: obj as object, wrap: true, flatten: true }) as unknown[];
    return Array.isArray(res) ? res : [];
  } catch (e) {
    throw mkError('rule', `JSONPath 求值失败: ${p}`, { cause: e });
  }
}

/** JSON 字符串安全解析（失败抛 AppError('parse')） */
export function parseJsonSafe(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw mkError('parse', `JSON 解析失败: ${String(text).slice(0, 120)}...`, { cause: e });
  }
}

/** JSONPath 规则求值（analyzeRule 分派入口） */
export function json(rule: string, ctx: { data: unknown }): { value: string; list: string[] } {
  const raw = jsonPathQueryRaw(ctx.data, rule);
  const list = raw.map(itemToString);
  return { value: list.length ? list[0] : '', list };
}

/** 任意值 → 字符串（对象/数组序列化，其余 String()） */
export function itemToString(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}
