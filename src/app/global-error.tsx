'use client';

import { useEffect } from 'react';

type GlobalErrorProps = {
  error: Error & { digest?: string };
  retry: () => void;
};

const GLOBAL_ERROR_STYLES = `
  :root {
    color-scheme: light dark;
    --ge-bg: #f6f3ec;
    --ge-fg: #181614;
    --ge-muted: #524b44;
    --ge-accent: #b83817;
    --ge-accent-hover: #992c10;
    --ge-accent-ink: #ffffff;
  }

  @media (prefers-color-scheme: dark) {
    :root {
      --ge-bg: #1c1917;
      --ge-fg: #f4efe8;
      --ge-muted: #bfb6aa;
      --ge-accent: #e37550;
      --ge-accent-hover: #ec8765;
      --ge-accent-ink: #191311;
    }
  }

  body {
    margin: 0;
    min-height: 100vh;
    background: var(--ge-bg);
    color: var(--ge-fg);
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  }

  .ge-main {
    box-sizing: border-box;
    max-width: 720px;
    margin: 12vh auto;
    padding: 32px;
  }

  .ge-eyebrow {
    margin: 0 0 12px;
    color: var(--ge-accent);
    font-size: 0.875rem;
    font-weight: 700;
  }

  .ge-title {
    margin: 0 0 16px;
    color: var(--ge-fg);
    font-size: clamp(2rem, 6vw, 3.5rem);
    line-height: 1.1;
  }

  .ge-text {
    margin: 0 0 24px;
    color: var(--ge-muted);
    line-height: 1.7;
  }

  .ge-button {
    border: 0;
    border-radius: 999px;
    padding: 12px 20px;
    background: var(--ge-accent);
    color: var(--ge-accent-ink);
    font: inherit;
    font-weight: 700;
    cursor: pointer;
  }

  .ge-button:hover {
    background: var(--ge-accent-hover);
  }
`;

export default function GlobalError({ error, retry }: GlobalErrorProps) {
  useEffect(() => {
    if (error.digest) console.error('Uygulama hatası', error.digest);
  }, [error]);

  return (
    <html lang="tr">
      <head>
        <style>{GLOBAL_ERROR_STYLES}</style>
      </head>
      <body>
        <main className="ge-main" role="alert">
          <p className="ge-eyebrow">Game Jam Platform</p>
          <h1 className="ge-title">Bir sorun oluştu.</h1>
          <p className="ge-text">
            Sayfa şu anda açılamıyor. Biraz sonra yeniden deneyebilirsin.
          </p>
          <button type="button" className="ge-button" onClick={retry}>
            Yeniden dene
          </button>
        </main>
      </body>
    </html>
  );
}
