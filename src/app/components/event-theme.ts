import type { CSSProperties } from 'react';
import type { EventTheme } from '@/lib/events/event';

export const EVENT_FONT_STACKS: Record<EventTheme['fontFamily'], string> = {
  system: 'var(--font-body)',
  serif: 'var(--font-serif)',
  mono: 'var(--font-mono)',
  display: 'var(--font-display)',
};

type Rgb = { r: number; g: number; b: number };
type Hsl = { h: number; s: number; l: number };

const FALLBACK_LIGHT_TEXT = '#181614';
const FALLBACK_DARK_TEXT = '#f4efe8';
const HEX_PATTERN = /^#[0-9a-fA-F]{6}$/;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeHex(input: string, fallback: string): string {
  return HEX_PATTERN.test(input) ? input.toLowerCase() : fallback;
}

function hexToRgb(hex: string): Rgb {
  const raw = hex.slice(1);
  return {
    r: Number.parseInt(raw.slice(0, 2), 16),
    g: Number.parseInt(raw.slice(2, 4), 16),
    b: Number.parseInt(raw.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }: Rgb): string {
  const part = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`;
}

function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: l * 100 };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: h * 60, s: s * 100, l: l * 100 };
}

function hslToHex({ h, s, l }: Hsl): string {
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = ln - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return rgbToHex({ r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255 });
}

function linearChannel(channel: number): number {
  const v = channel / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return 0.2126 * linearChannel(r) + 0.7152 * linearChannel(g) + 0.0722 * linearChannel(b);
}

export function contrastRatio(foreground: string, background: string): number {
  const l1 = relativeLuminance(foreground);
  const l2 = relativeLuminance(background);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

function minContrast(foreground: string, backgrounds: string[]): number {
  return Math.min(...backgrounds.map((bg) => contrastRatio(foreground, bg)));
}

function ensureContrast(
  hex: string,
  backgrounds: string[],
  direction: 'darker' | 'lighter',
  targetRatio = 4.8,
): string {
  if (minContrast(hex, backgrounds) >= targetRatio) return hex;
  const hsl = rgbToHsl(hexToRgb(hex));
  const step = direction === 'darker' ? -2.5 : 2.5;
  for (let i = 0; i < 40; i += 1) {
    const nextL = clamp(hsl.l + step * (i + 1), 0, 100);
    const candidate = hslToHex({ h: hsl.h, s: hsl.s, l: nextL });
    if (minContrast(candidate, backgrounds) >= targetRatio) return candidate;
  }
  return direction === 'darker' ? '#000000' : '#ffffff';
}

function bestInkFor(background: string): string {
  const darkContrast = contrastRatio(FALLBACK_LIGHT_TEXT, background);
  const lightContrast = contrastRatio('#ffffff', background);
  if (darkContrast >= 4.5 && darkContrast >= lightContrast) return FALLBACK_LIGHT_TEXT;
  if (lightContrast >= 4.5) return '#ffffff';
  return contrastRatio('#000000', background) >= lightContrast ? '#000000' : '#ffffff';
}

function mixHex(a: string, b: string, ratioB: number): string {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const t = clamp(ratioB, 0, 1);
  return rgbToHex({
    r: ca.r + (cb.r - ca.r) * t,
    g: ca.g + (cb.g - ca.g) * t,
    b: ca.b + (cb.b - ca.b) * t,
  });
}

function withAlpha(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Generates dual-mode (light & dark) scoped CSS custom properties for a single event.
 * Never touches :root, so one event's theme cannot leak to another (AC-20).
 * Keeps >= 4.5:1 contrast for text, muted text, accent, and button ink in both modes.
 */
export function buildEventThemeVars(theme: EventTheme): CSSProperties {
  const rawAccent = normalizeHex(theme.accentColor, '#b83817');
  const rawBg = normalizeHex(theme.backgroundColor, '#f6f3ec');
  const rawSurface = normalizeHex(theme.surfaceColor, '#fcfaf6');
  const rawText = normalizeHex(theme.textColor, FALLBACK_LIGHT_TEXT);

  const accentHsl = rgbToHsl(hexToRgb(rawAccent));
  const bgHsl = rgbToHsl(hexToRgb(rawBg));
  const rawBgLum = relativeLuminance(rawBg);

  // Light palette: preserve exact organizer colors when background is light,
  // or derive a calm tinted light canvas with the same hue when background is dark.
  const lightBg = rawBgLum >= 0.45
    ? rawBg
    : hslToHex({ h: bgHsl.h, s: clamp(bgHsl.s * 0.45, 4, 18), l: 94.5 });
  const lightSurface = rawBgLum >= 0.45 && relativeLuminance(rawSurface) >= 0.55
    ? rawSurface
    : hslToHex({ h: bgHsl.h, s: clamp(bgHsl.s * 0.35, 3, 14), l: 98.5 });
  const lightBand = mixHex(lightBg, lightSurface === lightBg ? rawAccent : '#1c1917', lightSurface === lightBg ? 0.05 : 0.055);
  const lightSurfaces = [lightBg, lightSurface, lightBand];

  const lightText = ensureContrast(
    rawBgLum >= 0.45 && relativeLuminance(rawText) < 0.45 ? rawText : FALLBACK_LIGHT_TEXT,
    lightSurfaces,
    'darker',
    7,
  );
  const lightMuted = ensureContrast(mixHex(lightText, lightBg, 0.34), lightSurfaces, 'darker', 4.8);
  const lightAccent = ensureContrast(rawAccent, lightSurfaces, 'darker', 4.8);
  const lightAccentInk = bestInkFor(lightAccent);
  const lightScrim = withAlpha(lightSurface, 0.91);

  // Dark palette: preserve exact organizer colors when background is already calm & dark,
  // or derive a muted stone/slate dark surface tinted with the event's hue.
  const darkTintHue = bgHsl.s >= 8 ? bgHsl.h : accentHsl.h;
  const darkTintSat = clamp(bgHsl.s >= 8 ? bgHsl.s * 0.42 : accentHsl.s * 0.24, 5, 17);
  const darkBg = rawBgLum < 0.22
    ? rawBg
    : hslToHex({ h: darkTintHue, s: darkTintSat, l: 11.5 });
  const darkBand = rawBgLum < 0.22 && relativeLuminance(rawSurface) < 0.28 && rawSurface !== rawBg
    ? mixHex(darkBg, rawSurface, 0.55)
    : hslToHex({ h: darkTintHue, s: darkTintSat, l: 14.5 });
  const darkSurface = rawBgLum < 0.22 && relativeLuminance(rawSurface) < 0.3
    ? rawSurface
    : hslToHex({ h: darkTintHue, s: darkTintSat, l: 17 });
  const darkSurfaces = [darkBg, darkSurface, darkBand];

  const darkText = ensureContrast(
    rawBgLum < 0.22 && relativeLuminance(rawText) > 0.45
      ? rawText
      : hslToHex({ h: darkTintHue, s: clamp(darkTintSat * 0.4, 2, 10), l: 93 }),
    darkSurfaces,
    'lighter',
    7,
  );
  const darkMuted = ensureContrast(mixHex(darkText, darkBg, 0.3), darkSurfaces, 'lighter', 4.8);
  const darkAccentSource = accentHsl.s > 78
    ? hslToHex({ h: accentHsl.h, s: 72, l: accentHsl.l })
    : rawAccent;
  const darkAccent = ensureContrast(darkAccentSource, darkSurfaces, 'lighter', 4.9);
  const darkAccentInk = bestInkFor(darkAccent);
  const darkScrim = withAlpha(darkSurface, 0.92);

  return {
    '--ev-font': EVENT_FONT_STACKS[theme.fontFamily],
    '--ev-light-bg': lightBg,
    '--ev-light-band': lightBand,
    '--ev-light-surface': lightSurface,
    '--ev-light-text': lightText,
    '--ev-light-muted': lightMuted,
    '--ev-light-border': withAlpha(lightText, 0.14),
    '--ev-light-border-strong': withAlpha(lightText, 0.26),
    '--ev-light-accent': lightAccent,
    '--ev-light-accent-soft': withAlpha(lightAccent, 0.11),
    '--ev-light-accent-ink': lightAccentInk,
    '--ev-light-scrim': lightScrim,
    '--ev-dark-bg': darkBg,
    '--ev-dark-band': darkBand,
    '--ev-dark-surface': darkSurface,
    '--ev-dark-text': darkText,
    '--ev-dark-muted': darkMuted,
    '--ev-dark-border': withAlpha(darkText, 0.14),
    '--ev-dark-border-strong': withAlpha(darkText, 0.26),
    '--ev-dark-accent': darkAccent,
    '--ev-dark-accent-soft': withAlpha(darkAccent, 0.16),
    '--ev-dark-accent-ink': darkAccentInk,
    '--ev-dark-scrim': darkScrim,
  } as CSSProperties;
}

export function formatEventDateTr(isoDate: string): string {
  return new Intl.DateTimeFormat('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Istanbul',
  }).format(new Date(`${isoDate}T00:00:00+03:00`));
}
