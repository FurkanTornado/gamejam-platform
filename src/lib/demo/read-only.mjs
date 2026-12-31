import { DEMO_READ_ONLY_MESSAGE, parseDemoReadOnlyValue } from './read-only-policy.mjs';

export { DEMO_READ_ONLY_MESSAGE };

export function isDemoReadOnly() {
  try {
    return parseDemoReadOnlyValue(process.env.DEMO_READ_ONLY);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : 'DEMO_READ_ONLY ayarı geçersiz.');
  }
}

export function assertDemoReadOnlyConfiguration() {
  if (isDemoReadOnly() && !process.env.DEMO_ACCOUNT_PASSWORD?.trim()) {
    throw new Error('Salt okunur demo için DEMO_ACCOUNT_PASSWORD ayarlanmalıdır.');
  }
}
