/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [
      {
        source: '/((?!api(?:/|$)|_next/static|_next/image|favicon.ico).*)',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: "frame-src 'self'",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
