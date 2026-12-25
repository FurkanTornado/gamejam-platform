'use client';

import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import {
  applyColorMode,
  applyMotionMode,
  PREFS_CHANGE_EVENT,
  readStoredColorMode,
  readStoredMotionMode,
  resolveColorMode,
  resolveMotionMode,
  type ColorMode,
  type MotionMode,
} from '@/app/components/theme-preferences';
import styles from '@/app/components/site-chrome.module.css';

function subscribe(onChange: () => void) {
  window.addEventListener(PREFS_CHANGE_EVENT, onChange);
  window.addEventListener('storage', onChange);
  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  darkQuery.addEventListener('change', onChange);
  motionQuery.addEventListener('change', onChange);
  return () => {
    window.removeEventListener(PREFS_CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onChange);
    darkQuery.removeEventListener('change', onChange);
    motionQuery.removeEventListener('change', onChange);
  };
}

function getColorSnapshot(): ColorMode {
  return resolveColorMode();
}

function getMotionSnapshot(): MotionMode {
  return resolveMotionMode();
}

function getServerSnapshot(): null {
  return null;
}

export function ThemeControls({ alwaysShowLabels = false }: { alwaysShowLabels?: boolean }) {
  const colorMode = useSyncExternalStore<ColorMode | null>(subscribe, getColorSnapshot, getServerSnapshot);
  const motionMode = useSyncExternalStore<MotionMode | null>(subscribe, getMotionSnapshot, getServerSnapshot);

  // Re-apply attributes after React Strict Mode dev remount and keep OS changes live when unset.
  useLayoutEffect(() => {
    const mode = resolveColorMode();
    document.documentElement.setAttribute('data-color-mode', mode);
    document.documentElement.style.colorScheme = mode;
    const storedMotion = readStoredMotionMode();
    if (storedMotion) {
      document.documentElement.setAttribute('data-motion', storedMotion);
    } else {
      document.documentElement.removeAttribute('data-motion');
    }
  }, []);

  useEffect(() => {
    const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleOsChange = (event: MediaQueryListEvent) => {
      if (!readStoredColorMode()) {
        applyColorMode(event.matches ? 'dark' : 'light', false);
      }
    };
    darkQuery.addEventListener('change', handleOsChange);
    return () => darkQuery.removeEventListener('change', handleOsChange);
  }, []);

  const isDark = colorMode === 'dark';
  const isReduced = motionMode === 'reduced';

  function toggleColorMode() {
    const next: ColorMode = resolveColorMode() === 'dark' ? 'light' : 'dark';
    applyColorMode(next, true);
  }

  function toggleMotionMode() {
    const next: MotionMode = resolveMotionMode() === 'reduced' ? 'normal' : 'reduced';
    applyMotionMode(next, true);
  }

  const labelClass = alwaysShowLabels ? undefined : styles.toolLabel;

  return (
    <>
      <button
        type="button"
        className={styles.toolBtn}
        onClick={toggleColorMode}
        aria-pressed={colorMode === null ? undefined : isDark}
        aria-label={
          colorMode === null
            ? 'Açık veya koyu görünümü değiştir'
            : isDark
              ? 'Açık görünüme geç'
              : 'Koyu görünüme geç'
        }
        title={isDark ? 'Açık görünüme geç' : 'Koyu görünüme geç'}
      >
        <span className={styles.toolIcon} aria-hidden="true">
          {isDark ? (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          ) : (
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
            </svg>
          )}
        </span>
        <span className={labelClass}>{colorMode === null ? 'Tema' : isDark ? 'Koyu' : 'Açık'}</span>
      </button>

      <button
        type="button"
        className={styles.toolBtn}
        onClick={toggleMotionMode}
        aria-pressed={motionMode === null ? undefined : isReduced}
        aria-label={
          motionMode === null
            ? 'Hareketleri azalt veya aç'
            : isReduced
              ? 'Hareketleri etkinleştir'
              : 'Hareketleri azalt'
        }
        title={isReduced ? 'Hareketleri etkinleştir' : 'Hareketleri azalt'}
      >
        <span className={styles.toolIcon} aria-hidden="true">
          {isReduced ? (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <path d="M6 5h4v14H6zM14 5h4v14h-4z" />
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12h14" />
              <path d="m13 6 6 6-6 6" />
            </svg>
          )}
        </span>
        <span className={labelClass}>
          {motionMode === null ? 'Hareket' : isReduced ? 'Sakin' : 'Hareket'}
        </span>
      </button>
    </>
  );
}
