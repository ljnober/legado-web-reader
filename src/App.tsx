import { Routes, Route, Navigate } from 'react-router-dom';
import MainLayout from '@/components/MainLayout';
import BookshelfPage from '@/pages/BookshelfPage';
import ExplorePage from '@/pages/ExplorePage';
import ProfilePage from '@/pages/ProfilePage';
import SearchPage from '@/pages/SearchPage';
import BookDetailPage from '@/pages/BookDetailPage';
import SourceManagePage from '@/pages/SourceManagePage';
import ProxySettingsPage from '@/pages/ProxySettingsPage';
import ReaderPage from '@/reader/ReaderPage';

/** 骨架 App：路由表已按 PRD 冻结，页面组件由包 C 实现后替换本文件仅改 import 即可。
 *  当前页面组件尚未实现 —— 包 C 完成 TaskC1 前请勿合并运行。 */
export default function App() {
  return (
    <Routes>
      <Route element={<MainLayout />}>
        <Route path="/" element={<Navigate to="/shelf" replace />} />
        <Route path="/shelf" element={<BookshelfPage />} />
        <Route path="/explore" element={<ExplorePage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/search" element={<SearchPage />} />
        <Route path="/detail/:bookKey" element={<BookDetailPage />} />
        <Route path="/sources" element={<SourceManagePage />} />
        <Route path="/proxies" element={<ProxySettingsPage />} />
      </Route>
      {/* 阅读页独立全屏路由（沉浸式，不带底部 Tab） */}
      <Route path="/read/:bookKey" element={<ReaderPage />} />
      <Route path="*" element={<Navigate to="/shelf" replace />} />
    </Routes>
  );
}
