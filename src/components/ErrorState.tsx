// ============ 错误态组件：错误图标 + 消息 + 可选重试 ============
import { Box, Button, Typography } from '@mui/material';
import { ErrorOutline } from '@mui/icons-material';

export interface ErrorStateProps {
  title?: string;
  message: string;
  retryLabel?: string;
  onRetry?: () => void;
}

export default function ErrorState({ title = '出错了', message, retryLabel = '重试', onRetry }: ErrorStateProps) {
  return (
    <Box
      sx={{
        py: 8,
        px: 3,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 1.5,
        textAlign: 'center',
      }}
    >
      <ErrorOutline sx={{ fontSize: 52, color: 'error.main' }} />
      <Typography variant="subtitle1" fontWeight={600}>
        {title}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 340, wordBreak: 'break-all' }}>
        {message}
      </Typography>
      {onRetry && (
        <Button variant="outlined" onClick={onRetry} sx={{ mt: 1 }}>
          {retryLabel}
        </Button>
      )}
    </Box>
  );
}
