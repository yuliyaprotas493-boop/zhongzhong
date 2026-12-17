import type { LedgerEntry } from '../types';
import { readLedgerAccount } from '../core/ledger';

const labels: Record<string, string> = { income:'收', expense:'支', debt:'借', credit:'赊', repay:'还', adjust:'校' };
export function kindLabel(kind: string) { return labels[kind] || '账'; }

export function signedAmount(e: LedgerEntry): string {
  if (e.kind === 'credit') return '欠 ' + e.amount;
  if (e.kind === 'expense' || e.kind === 'repay') return '-' + Math.abs(e.amount);
  if (e.kind === 'adjust') return (e.amount >= 0 ? '+' : '') + e.amount;
  return '+' + Math.abs(e.amount);
}

// 保持入账顺序。每页十二笔，余额始终从首笔累计，避免翻页后重新起算。
export function accountView(entries: readonly LedgerEntry[], knownCurrency: boolean, fallback: string, offset = 0) {
  const total = entries.length;
  const end = Math.min(total,Math.max(1,total - offset));
  const start = Math.max(0,end - 12);
  const rows = entries.slice(start,end).map((entry, i) => ({
    entry,
    balance: knownCurrency
      ? readLedgerAccount(entries.slice(0, start + i + 1), entry.currency || fallback, fallback).balance
      : undefined,
  }));
  const values = rows.flatMap(row => row.balance === undefined ? [] : [row.balance]);
  const low = Math.min(...values), high = Math.max(...values);
  const points = values.length === rows.length && values.length > 1 ? values.map((v, i) => ({
    x: 6 + 288 * i / (values.length - 1),
    y: low === high ? 31 : 54 - 46 * (v - low) / (high - low),
  })) : [];
  return { rows, points, start, end, total, line: points.map(p => p.x + ',' + p.y).join(' ') };
}
