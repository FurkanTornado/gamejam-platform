import { APIError, betterAuth } from 'better-auth';
import { toNextJsHandler } from 'better-auth/next-js';
import { getDatabasePool } from '@/lib/db/pool';
import { ensureUserProfile, findUserProfileByUserId } from '@/lib/auth/auth-repository';
import { AppError } from '@/lib/errors/app-error';
import { isDemoTeacherMode } from '@/lib/demo/teacher-mode.mjs';

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

function resolveAuthSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new AppError(
      'AUTH_UNAVAILABLE',
      'BETTER_AUTH_SECRET en az 32 karakter olacak şekilde yapılandırılmalıdır.',
    );
  }
  return secret;
}

function resolveAuthBaseUrl(): string {
  const raw = process.env.BETTER_AUTH_URL?.trim() || 'http://localhost:3000';
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new AppError('AUTH_UNAVAILABLE', 'BETTER_AUTH_URL geçerli bir URL olmalıdır.');
  }
  return parsed.origin;
}

function resolveTrustedProxies(): string[] | undefined {
  const raw = process.env.BETTER_AUTH_TRUSTED_PROXIES?.trim();
  if (!raw) {
    return undefined;
  }
  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return entries.length > 0 ? entries : undefined;
}

function createBetterAuthInstance() {
  const secret = resolveAuthSecret();
  const baseURL = resolveAuthBaseUrl();
  const trustedProxies = resolveTrustedProxies();
  const isTeacherDemo = isDemoTeacherMode();

  return betterAuth({
    database: getDatabasePool(),
    secret,
    baseURL,
    trustedOrigins: [baseURL],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      autoSignIn: false,
      revokeSessionsOnPasswordReset: true,
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: {
        enabled: false,
      },
    },
    rateLimit: {
      enabled: true,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: isTeacherDemo ? 100 : 10 },
        '/sign-up/email': { window: 60, max: 5 },
        '/change-password': { window: 60, max: 5 },
        '/request-password-reset': { window: 60, max: 3 },
        '/reset-password': { window: 60, max: 3 },
      },
    },
    advanced: {
      useSecureCookies: baseURL.startsWith('https://'),
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
      },
      ipAddress: trustedProxies ? { trustedProxies } : undefined,
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            await ensureUserProfile(user.id, user.name, 'pending_activation');
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const profile = await findUserProfileByUserId(session.userId);
            if (!profile || profile.accountStatus !== 'active') {
              throw new APIError('FORBIDDEN', {
                message: 'Aktif hesap profili gereklidir.',
              });
            }
          },
        },
      },
    },
  });
}

type BetterAuthInstance = ReturnType<typeof createBetterAuthInstance>;

const globalForAuth = globalThis as typeof globalThis & {
  gameJamBetterAuth?: BetterAuthInstance;
  gameJamBetterAuthHandler?: ReturnType<typeof toNextJsHandler>;
};

export function getBetterAuth(): BetterAuthInstance {
  if (!globalForAuth.gameJamBetterAuth) {
    globalForAuth.gameJamBetterAuth = createBetterAuthInstance();
  }
  return globalForAuth.gameJamBetterAuth;
}

export function getBetterAuthNextHandler(): ReturnType<typeof toNextJsHandler> {
  if (!globalForAuth.gameJamBetterAuthHandler) {
    globalForAuth.gameJamBetterAuthHandler = toNextJsHandler(getBetterAuth());
  }
  return globalForAuth.gameJamBetterAuthHandler;
}

export async function hashPasswordWithBetterAuth(password: string): Promise<string> {
  const ctx = await getBetterAuth().$context;
  return ctx.password.hash(password);
}
