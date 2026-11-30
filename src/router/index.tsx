// ============ 路由常量与小工具（路由表已在冻结的 src/App.tsx 中定义，本文件只提供路径常量） ============
import { useParams } from 'react-router-dom';

/** 全部路由路径（与冻结的 src/App.tsx 保持一致） */
export const ROUTES = {
  shelf: '/shelf',
  explore: '/explore',
  profile: '/profile',
  search: '/search',
  sources: '/sources',
  proxies: '/proxies',
  /** bookKey 形如 `${sourceUrl}::${bookUrl}`，含 `::`、`/`、`?` 等字符，必须 encodeURIComponent 后再进路径 */
  detail: (bookKey: string): string => `/detail/${encodeURIComponent(bookKey)}`,
  read: (bookKey: string): string => `/read/${encodeURIComponent(bookKey)}`,
} as const;

/** 读取 /detail/:bookKey、/read/:bookKey 的 bookKey（react-router 已自动解码） */
export function useBookKeyParam(): string {
  const { bookKey } = useParams();
  return bookKey ?? '';
}
