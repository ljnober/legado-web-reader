// ============ store 聚合入口（包 B） ============
// 包 C 按 `import { useSourceStore } from '@/store'` 使用。

import { logger } from '@/types';

import { useSourceStore } from '@/store/sourceStore';
import { useBookshelfStore } from '@/store/bookshelfStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useReaderStore } from '@/store/readerStore';
import { useSearchStore } from '@/store/searchStore';

export { useSourceStore, useBookshelfStore, useSettingsStore, useReaderStore, useSearchStore };

/** App 挂载时调一次：恢复书源（settingsStore 在模块加载时已从 LS 初始化，无需 hydrate）+ 装载书架 */
export function hydrateAllStores(): void {
  useSourceStore.getState().hydrate();
  void useBookshelfStore.getState().hydrate().catch((e) => {
    logger.warn('hydrateAllStores: bookshelf hydrate failed:', e);
  });
}

/** 模块级单例 re-export（persistedSourceList 编解码工具供源导入对话框复用） */
export {
  decodeSourceList,
  encodeSourceList,
  parsePersistedSourceList,
  PERSISTED_SCHEMA_VERSION,
} from '@/store/persistedSourceList';
