// ============ 空态组件：图标 + 标题 + 描述 + 可选操作按钮组 ============
import type { ReactNode } from 'react';
import { Box, Button, Typography } from '@mui/material';
import { InboxOutlined } from '@mui/icons-material';

export interface EmptyStateAction {
  label: string;
  onClick: () => void;
  variant?: 'text' | 'outlined' | 'contained';
}

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  actions?: EmptyStateAction[];
}

export default function EmptyState({ icon, title, description, actions }: EmptyStateProps) {
  return (
    <Box
      sx={{
        py: 10,
        px: 3,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 1.5,
        textAlign: 'center',
      }}
    >
      <Box sx={{ fontSize: 56, color: 'text.disabled', lineHeight: 1 }}>
        {icon ?? <InboxOutlined fontSize="inherit" />}
      </Box>
      <Typography variant="subtitle1" fontWeight={600}>
        {title}
      </Typography>
      {description && (
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ maxWidth: 320, whiteSpace: 'pre-line' }}
        >
          {description}
        </Typography>
      )}
      {actions && actions.length > 0 && (
        <Box sx={{ display: 'flex', gap: 1, mt: 1, flexWrap: 'wrap', justifyContent: 'center' }}>
          {actions.map((a) => (
            <Button key={a.label} variant={a.variant ?? 'outlined'} onClick={a.onClick}>
              {a.label}
            </Button>
          ))}
        </Box>
      )}
    </Box>
  );
}
