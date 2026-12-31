import { isDemoTeacherMode } from './teacher-mode.mjs';

/**
 * Production synthetic scanning is opt-in only for the isolated teacher demo.
 * The existing synthetic_dev adapter remains blocked in production.
 */
export function resolveSyntheticScanAdapter(configuredAdapter) {
  if (isDemoTeacherMode()) return 'teacher_demo_synthetic';
  if (process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production') return null;
  return configuredAdapter === 'synthetic_dev' ? 'synthetic_dev' : null;
}
