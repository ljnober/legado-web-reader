// ============ 书籍卡片：封面 + 书名（+ 作者 / 最新章节 / 进度），网格与列表双形态 ============
import { memo, type MouseEvent, type ReactNode } from 'react';
import { Box, Chip, ListItem, ListItemAvatar, ListItemText, Typography } from '@mui/material';
import { BookOutlined, MenuBook } from '@mui/icons-material';

export interface BookCardData {
  bookKey: string;
  name: string;
  author?: string;
  coverUrl?: string;
  /** 最新章节 / 来源等副标题 */
  subtitle?: string;
  /** 阅读进度文案，如「第 12 章 · 35%」 */
  progressText?: string;
  /** 进度 0..100（无进度为 null） */
  percent?: number | null;
  group?: string;
  selected?: boolean;
  onClick?: () => void;
  onContextMenu?: (e: MouseEvent) => void;
}

const FALLBACK_COVER_BG = 'linear-gradient(135deg, #5b7fa6 0%, #37506e 100%)';

function Cover({ url, size }: { url?: string; size: number }) {
  if (url) {
    return (
      <Box
        component="img"
        src={url}
        alt=""
        loading="lazy"
        onError={(e) => {
          // 加载失败隐藏 img，露出底色占位
          (e.currentTarget as HTMLImageElement).style.visibility = 'hidden';
        }}
        sx={{ width: size, height: size * 1.4, objectFit: 'cover', borderRadius: 1, bgcolor: 'grey.300' }}
      />
    );
  }
  return (
    <Box
      sx={{
        width: size,
        height: size * 1.4,
        borderRadius: 1,
        background: FALLBACK_COVER_BG,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: '#fff',
        flexShrink: 0,
      }}
    >
      <MenuBook sx={{ fontSize: size * 0.4 }} />
    </Box>
  );
}

/** 网格形态（书架网格 / 搜索结果网格） */
export function BookGridCard({ book }: { book: BookCardData }) {
  return (
    <Box
      onClick={book.onClick}
      onContextMenu={book.onContextMenu}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 0.5,
        cursor: 'pointer',
        alignItems: 'flex-start',
        outline: book.selected ? '2px solid' : 'none',
        outlineColor: 'primary.main',
        borderRadius: 1.5,
        p: 0.5,
      }}
    >
      <Box sx={{ position: 'relative', alignSelf: 'center' }}>
        <Cover url={book.coverUrl} size={96} />
        {book.percent != null && (
          <Box
            sx={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: 4,
              bgcolor: 'rgba(0,0,0,0.35)',
              borderBottomLeftRadius: 4,
              borderBottomRightRadius: 4,
              overflow: 'hidden',
            }}
          >
            <Box sx={{ width: `${Math.min(100, Math.max(0, book.percent))}%`, height: '100%', bgcolor: 'primary.main' }} />
          </Box>
        )}
      </Box>
      <Typography variant="body2" noWrap fontWeight={600} sx={{ maxWidth: 96 }}>
        {book.name}
      </Typography>
      {book.progressText ? (
        <Typography
          variant="caption"
          color="primary"
          noWrap
          sx={{ maxWidth: 96, display: 'block' }}
        >
          {book.progressText}
        </Typography>
      ) : (
        book.subtitle && (
          <Typography variant="caption" noWrap color="text.secondary" sx={{ maxWidth: 96 }}>
            {book.subtitle}
          </Typography>
        )
      )}
    </Box>
  );
}

/** 列表形态（搜索结果 / 分组列表） */
export function BookListCard({ book }: { book: BookCardData }) {
  return (
    <ListItem
      button
      onClick={book.onClick}
      onContextMenu={book.onContextMenu}
      selected={book.selected}
      alignItems="flex-start"
      sx={{ borderRadius: 1.5, mb: 0.5 }}
    >
      <ListItemAvatar sx={{ minWidth: 56 }}>
        <Cover url={book.coverUrl} size={44} />
      </ListItemAvatar>
      <ListItemText
        primary={
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography variant="body1" fontWeight={600} noWrap>
              {book.name}
            </Typography>
            {book.author && (
              <Typography variant="caption" color="text.secondary" noWrap>
                {book.author}
              </Typography>
            )}
          </Box>
        }
        secondary={
          <>
            {book.subtitle && (
              <Typography variant="body2" color="text.secondary" noWrap component="span" sx={{ display: 'block' }}>
                {book.subtitle}
              </Typography>
            )}
            {book.progressText && (
              <Typography variant="caption" color="primary" component="span" sx={{ display: 'block', mt: 0.25 }}>
                {book.progressText}
              </Typography>
            )}
          </>
        }
      />
      {book.group && book.group !== '__default' && (
        <Chip label={book.group} size="small" sx={{ alignSelf: 'center' }} />
      )}
    </ListItem>
  );
}

/** 默认导出 = 列表卡片（搜索页等通用场景） */
const BookCard = memo(function BookCard({ book }: { book: BookCardData }) {
  return <BookListCard book={book} />;
});
export default BookCard;

export function BookPlaceholderIcon(): ReactNode {
  return <BookOutlined />;
}
