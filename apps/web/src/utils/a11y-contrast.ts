export interface ContrastCheckPair {
  name: string;
  foreground: string;
  background: string;
  minimumRatio: number;
}

function parseHexChannel(hex: string, offset: number): number {
  return Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
}

function linearizeSrgb(channel: number): number {
  return channel <= 0.03928
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4;
}

/**
 * Computes WCAG 2.1 relative luminance for a 6-digit hex color (#RRGGBB).
 */
export function hexToRelativeLuminance(hex: string): number {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
    throw new Error(`Invalid 6-digit hex color: ${hex}`);
  }
  const r = linearizeSrgb(parseHexChannel(clean, 0));
  const g = linearizeSrgb(parseHexChannel(clean, 2));
  const b = linearizeSrgb(parseHexChannel(clean, 4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Computes WCAG 2.1 contrast ratio between foreground and background hex colors (1 to 21).
 */
export function getContrastRatio(foregroundHex: string, backgroundHex: string): number {
  const l1 = hexToRelativeLuminance(foregroundHex);
  const l2 = hexToRelativeLuminance(backgroundHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function meetsWcagAA(
  foregroundHex: string,
  backgroundHex: string,
  isLargeText = false,
): boolean {
  const threshold = isLargeText ? 3.0 : 4.5;
  return getContrastRatio(foregroundHex, backgroundHex) >= threshold;
}

export const STUDIO_WCAG_THEME_PAIRS: readonly ContrastCheckPair[] = [
  { name: 'Dark primary on base', foreground: '#F8FAFC', background: '#07090E', minimumRatio: 4.5 },
  { name: 'Dark secondary on surface-2', foreground: '#CBD5E1', background: '#131824', minimumRatio: 4.5 },
  { name: 'Dark muted on surface-1', foreground: '#8E9EB3', background: '#0D111A', minimumRatio: 4.5 },
  { name: 'Dark muted on surface-2', foreground: '#8E9EB3', background: '#131824', minimumRatio: 4.5 },
  { name: 'Dark cyan on surface-1', foreground: '#00F2FE', background: '#0D111A', minimumRatio: 4.5 },
  { name: 'Light primary on base', foreground: '#0F172A', background: '#F8FAFC', minimumRatio: 4.5 },
  { name: 'Light secondary on surface-2', foreground: '#334155', background: '#F1F5F9', minimumRatio: 4.5 },
  { name: 'Light muted on surface-2', foreground: '#475569', background: '#F1F5F9', minimumRatio: 4.5 },
  { name: 'Light cyan on surface-1', foreground: '#0369A1', background: '#FFFFFF', minimumRatio: 4.5 },
];
