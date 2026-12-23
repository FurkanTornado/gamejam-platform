export type ColorMode = 'light' | 'dark';
export type MotionMode = 'normal' | 'reduced';

export const COLOR_MODE_STORAGE_KEY = 'gj-color-mode';
export const MOTION_MODE_STORAGE_KEY = 'gj-motion';
export const PREFS_CHANGE_EVENT = 'gj-prefs-change';

/**
 * Runs synchronously in <head> before first paint to avoid flashing the wrong theme.
 * Order: saved user choice -> OS prefers-color-scheme -> light.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var d=document.documentElement;var saved=localStorage.getItem('${COLOR_MODE_STORAGE_KEY}');var mode=(saved==='light'||saved==='dark')?saved:(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');d.setAttribute('data-color-mode',mode);d.style.colorScheme=mode;var motion=localStorage.getItem('${MOTION_MODE_STORAGE_KEY}');if(motion==='reduced'||motion==='normal'){d.setAttribute('data-motion',motion);}}catch(e){}})();`;

export function readStoredColorMode(): ColorMode | null {
  try {
    const value = window.localStorage.getItem(COLOR_MODE_STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

export function resolveColorMode(): ColorMode {
  const stored = readStoredColorMode();
  if (stored) return stored;
  if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function applyColorMode(mode: ColorMode, persist: boolean): void {
  const root = document.documentElement;
  root.setAttribute('data-color-mode', mode);
  root.style.colorScheme = mode;
  if (persist) {
    try {
      window.localStorage.setItem(COLOR_MODE_STORAGE_KEY, mode);
    } catch {
      // Storage may be disabled in private contexts.
    }
  }
  window.dispatchEvent(new CustomEvent(PREFS_CHANGE_EVENT));
}

export function readStoredMotionMode(): MotionMode | null {
  try {
    const value = window.localStorage.getItem(MOTION_MODE_STORAGE_KEY);
    return value === 'reduced' || value === 'normal' ? value : null;
  } catch {
    return null;
  }
}

export function resolveMotionMode(): MotionMode {
  const stored = readStoredMotionMode();
  if (stored) return stored;
  if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return 'reduced';
  }
  return 'normal';
}

export function applyMotionMode(mode: MotionMode, persist: boolean): void {
  document.documentElement.setAttribute('data-motion', mode);
  if (persist) {
    try {
      window.localStorage.setItem(MOTION_MODE_STORAGE_KEY, mode);
    } catch {
      // Storage may be disabled in private contexts.
    }
  }
  window.dispatchEvent(new CustomEvent(PREFS_CHANGE_EVENT));
}
