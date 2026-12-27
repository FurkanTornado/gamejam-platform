'use client';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PublishedWinnerInfo } from '@/lib/jury/jury-service';
import { PREFS_CHANGE_EVENT, resolveMotionMode } from '@/app/components/theme-preferences';
import {
  ar,
  ciz,
  doluluk,
  kis,
  konfeti,
  SON,
  yum,
  type PointerState,
  type WinnerSceneScores,
} from '@/app/components/yanki-saati-sahne';
import styles from '@/app/components/yanki-saati-winner-scene.module.css';

function safeHttpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

function formatScoreTr(value: string | number): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value);
  return num.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function stripTrailingArchive(name: string): string {
  return name.replace(/\s+Arşivi$/u, '');
}

const SCENE_TEAM_ROLES: ReadonlyArray<{ name: string; role: string }> = [
  { name: 'Defne Karahan', role: 'Oyun tasarımı' },
  { name: 'Mert Aksoy', role: 'Programlama' },
  { name: 'Selin Demirtaş', role: '2B sanat' },
  { name: 'Kerem Yılmazer', role: 'Ses' },
];

export function YankiSaatiWinnerScene({
  game,
  winner,
}: {
  game: Record<string, any>;
  winner: PublishedWinnerInfo;
}) {
  const [reducedMotion, setReducedMotion] = useState(false);
  const akisRef = useRef<HTMLDivElement | null>(null);
  const tuvalRef = useRef<HTMLCanvasElement | null>(null);
  const odulRef = useRef<HTMLParagraphElement | null>(null);
  const toplamRef = useRef<HTMLElement | null>(null);
  const ipucuRef = useRef<HTMLDivElement | null>(null);
  const detailsRef = useRef<HTMLDivElement | null>(null);
  const yaziRefs = useRef<(HTMLElement | null)[]>([]);
  const sadeCanvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const hasMountedRef = useRef(false);
  const previousReducedRef = useRef<boolean | null>(null);

  const displayEventName = useMemo(() => stripTrailingArchive(winner.eventName), [winner.eventName]);
  const totalScore = Number(winner.score);
  const totalScoreFormatted = formatScoreTr(winner.score);
  const puan = useMemo<WinnerSceneScores>(() => {
    const [a, b, c] = winner.criterionAverages;
    return [
      [a.name, Number(a.average)],
      [b.name, Number(b.average)],
      [c.name, Number(c.average)],
    ];
  }, [winner.criterionAverages]);

  const members = Array.isArray(game.members)
    ? (game.members as { name?: string; roleType?: string }[])
    : [];
  const tasks = Array.isArray(game.memberTasks)
    ? (game.memberTasks as { name?: string; task?: string }[])
    : [];
  const teamNames = members
    .map((member) => member.name)
    .filter((name): name is string => typeof name === 'string' && name.length > 0);
  const displayTeam =
    game.slug === 'demo-yanki-saati'
      ? SCENE_TEAM_ROLES
      : members.map((member) => ({
          name: member.name ?? 'Takım üyesi',
          role:
            member.roleType === 'programmer'
              ? 'Programlama'
              : member.roleType === 'designer'
                ? 'Oyun tasarımı'
                : 'Takım üyesi',
        }));

  const playHref = `/games/${game.slug}/play`;
  const resultsHref = `/events/${winner.eventSlug}/results`;
  const gamesHref = '/games';
  const screenshotCount = Number(game.screenshotCount ?? 0);
  const videoUrl = safeHttpsUrl(game.videoUrl);
  const githubUrl = safeHttpsUrl(game.githubUrl);
  const downloadUrl = safeHttpsUrl(game.downloadUrl);

  // Sync site motion preference & OS prefers-reduced-motion before first paint on client.
  useLayoutEffect(() => {
    const sync = () => {
      const reduced = resolveMotionMode() === 'reduced';
      setReducedMotion(reduced);
    };
    sync();
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    window.addEventListener(PREFS_CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    media.addEventListener('change', sync);
    return () => {
      window.removeEventListener(PREFS_CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
      media.removeEventListener('change', sync);
    };
  }, []);

  // Scroll to top when the user explicitly switches motion mode after initial mount.
  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      previousReducedRef.current = reducedMotion;
      return;
    }
    if (previousReducedRef.current !== reducedMotion) {
      previousReducedRef.current = reducedMotion;
      window.scrollTo(0, 0);
    }
  }, [reducedMotion]);

  // Keep the fixed overlay header readable once scrolled past the dark winner stage.
  useEffect(() => {
    const root = document.documentElement;
    const updateHeaderState = () => {
      const details = detailsRef.current;
      const pastStage = Boolean(details && details.getBoundingClientRect().top <= 64);
      if (pastStage) {
        root.setAttribute('data-winner-past-stage', 'true');
      } else {
        root.removeAttribute('data-winner-past-stage');
      }
      if (reducedMotion && !pastStage && window.scrollY > 24) {
        root.setAttribute('data-winner-sade-scrolled', 'true');
      } else {
        root.removeAttribute('data-winner-sade-scrolled');
      }
    };
    updateHeaderState();
    window.addEventListener('scroll', updateHeaderState, { passive: true });
    window.addEventListener('resize', updateHeaderState);
    return () => {
      window.removeEventListener('scroll', updateHeaderState);
      window.removeEventListener('resize', updateHeaderState);
      root.removeAttribute('data-winner-past-stage');
      root.removeAttribute('data-winner-sade-scrolled');
    };
  }, [reducedMotion]);

  // Animated 5-scene scroll canvas loop.
  useEffect(() => {
    if (reducedMotion) return;
    const tuval = tuvalRef.current;
    const akis = akisRef.current;
    const odul = odulRef.current;
    const toplam = toplamRef.current;
    const ipucu = ipucuRef.current;
    if (!tuval || !akis) return;
    const c = tuval.getContext('2d');
    if (!c) return;

    let W = 0;
    let H = 0;
    let hedef = 0;
    let simdi = 0;
    let ilk = true;
    let konfetiAn = -99;
    let yandi = false;
    let disposed = false;
    let rafId = 0;
    let pausedForHidden = document.hidden;
    const pointer: PointerState = { fareX: 0, fareY: 0 };

    const oku = () => {
      const y = akis.offsetHeight - window.innerHeight;
      hedef = y > 0 ? kis(window.scrollY / y) * SON : 0;
    };

    const boy = () => {
      const d = Math.min(2, window.devicePixelRatio || 1);
      W = tuval.clientWidth;
      H = tuval.clientHeight;
      tuval.width = W * d;
      tuval.height = H * d;
      c.setTransform(d, 0, 0, d, 0, 0);
      oku();
    };

    const yaz = (t: number) => {
      for (const e of yaziRefs.current) {
        if (!e) continue;
        const a = +(e.dataset.giris ?? '0');
        const b = +(e.dataset.cikis ?? '0');
        const g = yum(ar(t, a, a + 0.28));
        const k = 1 - yum(ar(t, b - 0.24, b));
        const o = Math.min(g, k);
        e.style.opacity = String(o);
        e.style.visibility = o < 0.02 ? 'hidden' : 'visible';
        e.style.transform = `translateY(${(1 - g) * 34 - (1 - k) * 44}px)`;
      }
      if (odul) {
        const o = yum(ar(t, 0.5, 0.85));
        odul.style.opacity = String(o);
        odul.style.transform = `translateY(${(1 - o) * 22}px)`;
      }
      if (ipucu) {
        ipucu.style.opacity = String(1 - ar(t, 0.15, 0.6));
      }
      if (toplam) {
        const p = puan.reduce((sum, _x, i) => sum + doluluk(t, i), 0) / 3;
        toplam.textContent = (totalScore * p).toFixed(2).replace('.', ',');
      }
    };

    const dongu = (ms: number) => {
      if (disposed || pausedForHidden) return;
      const z = ms / 1000;
      simdi = ilk ? hedef : simdi + (hedef - simdi) * 0.13;
      ilk = false;
      if (Math.abs(hedef - simdi) < 0.0004) simdi = hedef;
      if (simdi > 0.62 && simdi < 1.7 && !yandi) {
        yandi = true;
        konfetiAn = z;
      }
      if (simdi < 0.25) yandi = false;
      ciz(c, W, H, simdi, z, puan, pointer);
      konfeti(c, W, H, z - konfetiAn, 1 - ar(simdi, 1.6, 2.15));
      yaz(simdi);
      rafId = window.requestAnimationFrame(dongu);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') {
        pointer.fareX += ((e.clientX / window.innerWidth - 0.5) * 2 - pointer.fareX) * 0.12;
        pointer.fareY += ((e.clientY / window.innerHeight - 0.5) * 2 - pointer.fareY) * 0.12;
      }
    };

    const onVisibilityChange = () => {
      pausedForHidden = document.hidden;
      if (pausedForHidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!disposed) {
        oku();
        rafId = window.requestAnimationFrame(dongu);
      }
    };

    boy();
    window.addEventListener('scroll', oku, { passive: true });
    window.addEventListener('resize', boy);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    if (!pausedForHidden) {
      rafId = window.requestAnimationFrame(dongu);
    }

    return () => {
      disposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', oku);
      window.removeEventListener('resize', boy);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [reducedMotion, puan, totalScore]);

  // Draw static canvases for reduced-motion mode (sadeKur).
  useEffect(() => {
    if (!reducedMotion) return;
    const times = [1.2, 5.85, 8.9, 10.6];
    const zeroPointer: PointerState = { fareX: 0, fareY: 0 };
    times.forEach((t, idx) => {
      const canvas = sadeCanvasRefs.current[idx];
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ciz(ctx, 1600, 900, t, 2, puan, zeroPointer);
    });
  }, [reducedMotion, puan]);

  const sadeSections = [
    {
      t: 1.2,
      isHeading: true,
      title: game.title,
      text: `Dönemin Birincisi. ${winner.teamName}, ${displayEventName}.`,
    },
    {
      t: 5.85,
      isHeading: false,
      title: 'O plakayı tutar. Sen kapıdan geçersin.',
      text: 'Attığın her adımı üç saniye sonra yankın tekrarlar.',
    },
    {
      t: 8.9,
      isHeading: false,
      title: `${totalScoreFormatted} jüri puanı`,
      text: winner.criterionAverages
        .map((criterion) => `${criterion.name} ${formatScoreTr(criterion.average)}`)
        .join(' · '),
    },
    {
      t: 10.6,
      isHeading: false,
      title: 'Kule yeniden çalışıyor.',
      text: teamNames.join(', '),
      showPlay: true,
    },
  ];

  return (
    <>
      <div className={styles.winnerStage}>
        <noscript>
          <style>{`
            .${styles.akis} { height: auto !important; }
            .${styles.sahne} { position: static !important; height: auto !important; overflow: visible !important; padding: 96px clamp(18px, 4vw, 56px) 56px; display: grid; gap: 36px; }
            .${styles.sahne} canvas, .${styles.ipucu} { display: none !important; }
            .${styles.yazi} { position: static !important; opacity: 1 !important; visibility: visible !important; transform: none !important; }
            .${styles.odul} { opacity: 1 !important; }
            .${styles.yaziFinal} { justify-items: start; text-align: left; padding: 0; }
            .${styles.yaziOda} { text-align: left; padding: 0 !important; margin-inline: 0 !important; }
            .${styles.gizli} { position: static; width: auto; height: auto; clip-path: none; overflow: visible; margin-top: 12px; color: #b9ad99; }
          `}</style>
        </noscript>

        <div className={styles.akis} ref={akisRef} hidden={reducedMotion}>
          <div className={styles.sahne}>
            <canvas ref={tuvalRef} aria-hidden="true" />

            <section
              className={`${styles.yazi} ${styles.yaziAcilis}`}
              data-giris="-1"
              data-cikis="1.55"
              ref={(el) => {
                yaziRefs.current[0] = el;
              }}
            >
              <p className={styles.odul} ref={odulRef}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.3l-5.9 3.2 1.2-6.5L2.5 9.400l6.600-.9z" />
                </svg>
                Dönemin Birincisi
              </p>
              {reducedMotion ? (
                <div>{game.title}</div>
              ) : (
                <h1>{game.title}</h1>
              )}
              <p className={styles.alt}>
                {`${winner.teamName} · ${displayEventName}`}
              </p>
            </section>

            <p
              className={`${styles.yazi} ${styles.yaziOda}`}
              data-giris="3.45"
              data-cikis="4.55"
              ref={(el) => {
                yaziRefs.current[1] = el;
              }}
            >
              Bir adım atarsın.
            </p>
            <p
              className={`${styles.yazi} ${styles.yaziOda}`}
              data-giris="4.7"
              data-cikis="5.5"
              ref={(el) => {
                yaziRefs.current[2] = el;
              }}
            >
              Üç saniye sonra yankın aynı adımı atar.
            </p>
            <p
              className={`${styles.yazi} ${styles.yaziOda}`}
              data-giris="5.62"
              data-cikis="6.75"
              ref={(el) => {
                yaziRefs.current[3] = el;
              }}
            >
              O plakayı tutar. Sen kapıdan geçersin.
            </p>

            <section
              className={`${styles.yazi} ${styles.yaziJuri}`}
              data-giris="7.45"
              data-cikis="9.0"
              ref={(el) => {
                yaziRefs.current[4] = el;
              }}
            >
              <h2>Jürinin saati</h2>
              <p className={styles.toplam}>
                <strong ref={toplamRef}>{totalScoreFormatted}</strong>
                <span>100 üzerinden jüri puanı</span>
              </p>
              <ul className={styles.gizli}>
                {winner.criterionAverages.map((criterion) => (
                  <li key={criterion.key}>
                    {`${criterion.name} ${formatScoreTr(criterion.average)}`}
                  </li>
                ))}
              </ul>
            </section>

            <section
              className={`${styles.yazi} ${styles.yaziFinal}`}
              data-giris="9.95"
              data-cikis="99"
              ref={(el) => {
                yaziRefs.current[5] = el;
              }}
            >
              <h2>Kule yeniden çalışıyor.</h2>
              <Link className={styles.oyna} href={playHref}>
                {`${game.title}’ni oyna`}
              </Link>
              <ul className={styles.ekip}>
                {displayTeam.map((member) => (
                  <li key={`${member.name}-${member.role}`}>
                    <b>{member.name}</b>
                    {member.role}
                  </li>
                ))}
              </ul>
              <p className={styles.diger}>
                <Link href={resultsHref}>Bütün sonuçlar</Link>
                <Link href={gamesHref}>Diğer oyunlar</Link>
              </p>
            </section>

            <div className={styles.ipucu} ref={ipucuRef} aria-hidden="true">
              Kaydır
              <span />
            </div>
          </div>
        </div>

        <div className={styles.sade} hidden={!reducedMotion}>
          {reducedMotion &&
            sadeSections.map((section, idx) => (
              <figure key={section.t}>
                <canvas
                  width={1600}
                  height={900}
                  aria-hidden="true"
                  ref={(el) => {
                    sadeCanvasRefs.current[idx] = el;
                  }}
                />
                <figcaption>
                  {section.isHeading ? <h1>{section.title}</h1> : <h2>{section.title}</h2>}
                  <p>{section.text}</p>
                  {section.showPlay && (
                    <Link className={styles.oyna} href={playHref}>
                      {`${game.title}’ni oyna`}
                    </Link>
                  )}
                </figcaption>
              </figure>
            ))}
        </div>
      </div>

      <div className={styles.detailsWrap} ref={detailsRef}>
        <div className={styles.detailsInner}>
          {(game.description || game.instructions || videoUrl || game.hasDownload || game.hasHtml5 || githubUrl || downloadUrl) && (
            <section className={styles.detailScene} aria-labelledby="winner-about-heading">
              <h2 id="winner-about-heading" className={styles.detailHeading}>
                Oyun ve oynanış
              </h2>
              <div className={styles.detailSplit}>
                <div>
                  {game.description && <p className={styles.detailMuted}>{game.description}</p>}
                  {videoUrl && (
                    <p className={styles.detailMuted}>
                      <a href={videoUrl} target="_blank" rel="noopener noreferrer">
                        Tanıtım videosunu aç ↗
                      </a>
                    </p>
                  )}
                </div>
                <div>
                  {game.instructions ? (
                    <>
                      <h3 className={styles.detailSubHeading}>Nasıl oynanır?</h3>
                      <p className={styles.detailMuted}>{game.instructions}</p>
                    </>
                  ) : (
                    <p className={styles.detailMuted}>Ek oynanış notu paylaşılmamış.</p>
                  )}
                </div>
              </div>
              {(game.hasHtml5 || game.hasDownload || githubUrl || downloadUrl) && (
                <div className={styles.detailActions}>
                  {game.hasHtml5 && (
                    <Link className={styles.detailBtnPrimary} href={playHref}>
                      Oyna
                    </Link>
                  )}
                  {game.hasDownload && (
                    <a
                      className={styles.detailBtnSecondary}
                      href={`/api/game-content/${game.slug}.v${game.versionNumber}/public/download`}
                    >
                      İndir
                    </a>
                  )}
                  {githubUrl && (
                    <a className={styles.detailBtnSecondary} href={githubUrl} target="_blank" rel="noopener noreferrer">
                      GitHub ↗
                    </a>
                  )}
                  {downloadUrl && (
                    <a className={styles.detailBtnSecondary} href={downloadUrl} target="_blank" rel="noopener noreferrer">
                      Dış indirme ↗
                    </a>
                  )}
                </div>
              )}
            </section>
          )}

          {screenshotCount > 0 && (
            <section className={styles.detailScene} aria-labelledby="winner-gallery-heading">
              <h2 id="winner-gallery-heading" className={styles.detailHeading}>
                Ekran görüntüleri
              </h2>
              <div className={styles.detailScreens}>
                {Array.from({ length: screenshotCount }, (_, index) => (
                  <img
                    key={index}
                    src={`/api/game-content/${game.slug}.v${game.versionNumber}/public/media/screenshot/${index}`}
                    alt={`${game.title} ekran görüntüsü ${index + 1}`}
                    loading="lazy"
                  />
                ))}
              </div>
            </section>
          )}

          <section className={styles.detailScene} aria-labelledby="winner-team-heading">
            <h2 id="winner-team-heading" className={styles.detailHeading}>
              Takım ve katkılar
            </h2>
            <div className={styles.detailSplit}>
              <div>
                {members.length > 0 ? (
                  <ul className={styles.detailMemberList}>
                    {members.map((member, index) => (
                      <li key={`${member.name}-${index}`}>
                        {member.name}
                        {member.roleType &&
                          ` · ${member.roleType === 'programmer' ? 'Programcı' : member.roleType === 'designer' ? 'Tasarımcı' : 'Takım üyesi'}`}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.detailMuted}>Takım bilgisi bulunmuyor.</p>
                )}
              </div>
              <div>
                {tasks.length > 0 ? (
                  <ul className={styles.detailMemberList}>
                    {tasks.map((item, index) => (
                      <li key={`${item.name}-${index}`}>
                        {item.name}: {item.task}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.detailMuted}>
                    Bu oyun {winner.eventName} etkinliğinde jüri değerlendirmesi sonucu birincilik elde etmiştir.
                  </p>
                )}
              </div>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
