import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const root = new URL('../', import.meta.url);

test('demo notice keeps the winner overlay and sticky site headers below it', async () => {
  const [layout, globalStyles, siteHeaderStyles, organizerHeaderStyles] = await Promise.all([
    readFile(new URL('src/app/layout.tsx', root), 'utf8'),
    readFile(new URL('src/app/globals.css', root), 'utf8'),
    readFile(new URL('src/app/components/site-chrome.module.css', root), 'utf8'),
    readFile(new URL('src/app/components/organizer-header.module.css', root), 'utf8'),
  ]);

  assert.ok(/data-demo-read-only=\{isReadOnlyDemo \? 'true' : undefined\}/.test(layout), 'root layout exposes the demo banner state');
  assert.ok(/\.demo-read-only-banner\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;/s.test(globalStyles), 'demo notice remains at the top');
  assert.ok(/--demo-banner-height:\s*32px/.test(globalStyles), 'desktop banner height is defined');
  assert.ok(/--demo-banner-height:\s*48px/.test(globalStyles), 'mobile banner height is defined');
  assert.ok(/\.header\s*\{[^}]*top:\s*var\(--demo-banner-height,\s*0px\)/s.test(siteHeaderStyles), 'site sticky header uses the notice offset');
  assert.ok(/\.headerOverlay\s*\{[^}]*top:\s*var\(--demo-banner-height,\s*0px\)/s.test(siteHeaderStyles), 'winner overlay uses the notice offset');
  assert.ok(/\.header\s*\{[^}]*top:\s*var\(--demo-banner-height,\s*0px\)/s.test(organizerHeaderStyles), 'organizer sticky header uses the notice offset');
});
