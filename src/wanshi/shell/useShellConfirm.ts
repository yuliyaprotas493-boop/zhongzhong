// 前端壳 · 应用内确认弹层状态机（替代原生 confirm，支持危险操作二次确认与草稿预览）
import { reactive } from 'vue';
import type { SuspendedProsePreview } from '../core/kernel/turnSuspension';

export interface ShellConfirmOptions {
  title: string;
  body: string;
  danger?: boolean;
  confirmText?: string;
  prosePreview?: SuspendedProsePreview;
  recoveredInput?: string;
  confirmDisabled?: boolean;
  action: () => void;
}

export function useShellConfirm() {
  const confirmDlg = reactive({
    open: false,
    title: '',
    body: '',
    danger: false,
    confirmText: '确认',
    prosePreview: undefined as SuspendedProsePreview | undefined,
    recoveredInput: undefined as string | undefined,
    confirmDisabled: false,
    action: null as null | (() => void),
  });

  function askConfirm(opts: ShellConfirmOptions) {
    confirmDlg.title = opts.title;
    confirmDlg.body = opts.body;
    confirmDlg.danger = !!opts.danger;
    confirmDlg.confirmText = opts.confirmText || '确认';
    confirmDlg.prosePreview = opts.prosePreview;
    confirmDlg.recoveredInput = opts.recoveredInput;
    confirmDlg.confirmDisabled = !!opts.confirmDisabled;
    confirmDlg.action = opts.action;
    confirmDlg.open = true;
  }

  function closeConfirmDialog() {
    confirmDlg.open = false;
    confirmDlg.action = null;
    confirmDlg.prosePreview = undefined;
    confirmDlg.recoveredInput = undefined;
    confirmDlg.confirmDisabled = false;
  }

  function onConfirmDialog() {
    if (confirmDlg.confirmDisabled) return;
    const act = confirmDlg.action;
    closeConfirmDialog();
    act?.();
  }

  return { confirmDlg, askConfirm, closeConfirmDialog, onConfirmDialog };
}
