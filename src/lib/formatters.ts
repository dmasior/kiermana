import type { CurrencyCode } from '../types/portfolio';

function normalizeZero(value: number, fractionDigits: number): number {
  const threshold = Math.pow(10, -(fractionDigits + 1));
  return Math.abs(value) < threshold ? 0 : value;
}

export function formatMoney(
  value: number,
  currency: CurrencyCode,
  fractionDigits = 2
): string {
  if (!Number.isFinite(value)) return '—';
  const clean = normalizeZero(value, fractionDigits);
  const formatted = new Intl.NumberFormat('pl-PL', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(clean);
  return `${formatted} ${currency}`;
}

export function formatSignedMoney(
  value: number,
  currency: CurrencyCode,
  fractionDigits = 2
): string {
  if (!Number.isFinite(value)) return '—';
  const clean = normalizeZero(value, fractionDigits);
  const prefix = clean > 0 ? '+' : '';
  return `${prefix}${formatMoney(clean, currency, fractionDigits)}`;
}

export function formatPercent(value: number, fractionDigits = 2): string {
  if (!Number.isFinite(value)) return '—';
  const clean = normalizeZero(value, fractionDigits);
  const prefix = clean > 0 ? '+' : '';
  const formatted = new Intl.NumberFormat('pl-PL', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(clean);
  return `${prefix}${formatted}%`;
}

export function formatNumber(value: number, maxDecimals = 4): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('pl-PL', {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  }).format(value);
}

export function formatFxRate(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('pl-PL', {
    minimumFractionDigits: 4,
    maximumFractionDigits: 4,
  }).format(value);
}

export function formatDateTimePl(date: Date): string {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('pl-PL', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(date);
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
