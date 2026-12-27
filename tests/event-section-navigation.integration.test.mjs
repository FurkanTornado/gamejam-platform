import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { getEventSectionNavigation } from '../src/lib/events/event-section-links.ts';

const gamePageSource = readFileSync(new URL('../src/app/games/[slug]/play/page.tsx', import.meta.url), 'utf8');
const gamePlayerSource = readFileSync(new URL('../src/app/components/game-player.tsx', import.meta.url), 'utf8');

const slug = 'synthetic-navigation-event';

function menu(status, roles, authenticated = true, current = null) {
  return getEventSectionNavigation({ slug, status, roles, authenticated, current });
}

function labels(status, roles, authenticated = true) {
  return menu(status, roles, authenticated).links.map((item) => item.label);
}

test('event section menu is stable for the same participant role across all sections', () => {
  const expected = [
    'Başvuru', 'Katılım', 'Eğitimler', 'Takımım', 'Destek',
    'Duyurular', 'Sosyal alan', 'Oylama', 'Sonuçlar', 'Belgelerim',
  ];
  for (const current of ['apply', 'participation', 'training', 'team', 'support', 'announcements', 'social', 'vote', 'results', 'certificates']) {
    const navigation = menu('published', ['participant'], true, current);
    assert.deepEqual(navigation.links.map((item) => item.label), expected, `${current} sayfası menü sırası`);
    assert.equal(navigation.activeKey, current, `${current} etkin düğmesi`);
  }
});

test('organizer, instructor, jury, participant, applicant, and visitor links match their access', () => {
  assert.deepEqual(labels('published', ['organizer'], true), [
    'Başvuru', 'Katılım', 'Eğitimler', 'Kişisel hakediş', 'Destek',
    'Duyurular', 'Sosyal alan', 'Oylama', 'Sonuçlar', 'Belgelerim',
  ]);
  assert.deepEqual(labels('published', ['instructor'], true), [
    'Başvuru', 'Katılım', 'Eğitimler', 'Kişisel hakediş', 'Destek',
    'Duyurular', 'Sosyal alan', 'Oylama', 'Sonuçlar', 'Belgelerim',
  ]);
  assert.deepEqual(labels('published', ['jury'], true), [
    'Başvuru', 'Katılım', 'Duyurular', 'Sosyal alan', 'Jüri',
    'Oylama', 'Sonuçlar', 'Belgelerim',
  ]);
  assert.deepEqual(labels('published', ['applicant'], true), [
    'Başvuru', 'Katılım', 'Duyurular', 'Sosyal alan', 'Oylama', 'Sonuçlar', 'Belgelerim',
  ]);
  assert.deepEqual(labels('published', [], false), [
    'Başvuru', 'Katılım', 'Sosyal alan', 'Oylama', 'Sonuçlar',
  ]);
});

test('archived event omits application while keeping valid participant destinations', () => {
  assert.deepEqual(labels('archived', ['participant'], true), [
    'Katılım', 'Eğitimler', 'Takımım', 'Destek',
    'Duyurular', 'Sosyal alan', 'Oylama', 'Sonuçlar', 'Belgelerim',
  ]);
  assert.equal(labels('archived', ['participant'], true).includes('Başvuru'), false);
});

test('draft event only exposes pages available to its organizer', () => {
  assert.deepEqual(labels('draft', ['organizer'], true), [
    'Eğitimler', 'Kişisel hakediş', 'Destek', 'Sosyal alan',
  ]);
  assert.deepEqual(labels('draft', ['participant'], true), []);
});

test('play route opens the iframe directly and preserves its restricted frame settings', () => {
  assert.match(gamePageSource, /<GamePlayer[\s\S]*?publicReference=/);
  assert.match(gamePlayerSource, /src=\{source\}/);
  assert.doesNotMatch(gamePlayerSource, /setPlaying|!playing\s*\?/);
  assert.match(gamePlayerSource, /sandbox="allow-scripts allow-pointer-lock"/);
  assert.match(gamePlayerSource, /allow="fullscreen; gamepad"/);
  assert.match(gamePlayerSource, /referrerPolicy="no-referrer"/);
});
