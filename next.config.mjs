/** @type {import('next').NextConfig} */
const configuredAppUrl = process.env.BETTER_AUTH_URL;
const isProductionHttps =
  process.env.NODE_ENV === 'production' &&
  typeof configuredAppUrl === 'string' &&
  (() => {
    try {
      return new URL(configuredAppUrl).protocol === 'https:';
    } catch {
      return false;
    }
  })();

const nextConfig = {
  distDir: process.env.GAMEJAM_NEXT_DIST_DIR || '.next',
  serverExternalPackages: ['pdfkit'],
  experimental: {
    proxyClientMaxBodySize: process.env.DEMO_TEACHER_MODE?.trim() === 'true' ? '220mb' : '12mb',
  },
  outputFileTracingIncludes: {
    '/api/certificates/*/pdf': ['./src/lib/certificates/fonts/**/*'],
  },
  async headers() {
    return [
      {
        source: '/((?!api/game-content(?:/|$)|_next/static|_next/image|favicon.ico).*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Content-Security-Policy',
            value: "frame-src 'self'; frame-ancestors 'none'",
          },
          ...(isProductionHttps
            ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]
            : []),
        ],
      },
    ];
  },
};

export default nextConfig;
