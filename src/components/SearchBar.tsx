// ============ 搜索输入条（受控组件，Enter 提交） ============
import type { KeyboardEvent } from 'react';
import { IconButton, InputAdornment, Paper, TextField } from '@mui/material';
import { Close, Search } from '@mui/icons-material';

export interface SearchBarProps {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  placeholder?: string;
  autoFocus?: boolean;
}

export default function SearchBar({ value, onChange, onSubmit, placeholder = '搜索书名 / 作者', autoFocus }: SearchBarProps) {
  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Enter') onSubmit();
  };
  return (
    <Paper
      square
      elevation={0}
      sx={{
        position: 'sticky',
        top: 0,
        zIndex: (theme) => theme.zIndex.appBar,
        bgcolor: 'background.paper',
        p: 1,
        pt: 'calc(env(safe-area-inset-top) + 8px)',
      }}
    >
      <TextField
        fullWidth
        size="small"
        value={value}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        sx={{ bgcolor: 'action.hover', borderRadius: 2 }}
        InputProps={{
          startAdornment: (
            <InputAdornment position="start">
              <Search fontSize="small" />
            </InputAdornment>
          ),
          endAdornment: value ? (
            <InputAdornment position="end">
              <IconButton size="small" onClick={() => onChange('')}>
                <Close fontSize="small" />
              </IconButton>
            </InputAdornment>
          ) : undefined,
        }}
      />
    </Paper>
  );
}
