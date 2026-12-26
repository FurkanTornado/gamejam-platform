"use client";
import { useRef, useState } from "react";
import styles from "./games.module.css";

export function GamePlayer({ title, publicReference }: { title: string; publicReference: string }) {
  const frame = useRef<HTMLIFrameElement | null>(null), startButton = useRef<HTMLButtonElement | null>(null);
  const [playing, setPlaying] = useState(false), [restart, setRestart] = useState(0);
  const source = `/api/game-content/${publicReference}/public/index.html`;
  return <section aria-label={`${title} oyun alanı`}>
    {!playing ? <button ref={startButton} className={styles.button} type="button" onClick={() => setPlaying(true)}>Oyna</button> : <>
      <div className={styles.playerToolbar}>
        <button className={styles.secondary} type="button" onClick={() => setRestart((value) => value + 1)}>Yeniden başlat</button>
        <button className={styles.secondary} type="button" onClick={() => frame.current?.requestFullscreen()}>Tam ekran</button>
        <button className={styles.secondary} type="button" onClick={() => { setPlaying(false); requestAnimationFrame(() => startButton.current?.focus()); }}>Oyundan çık</button>
      </div>
      <div className={styles.screen}>
        <iframe key={restart} ref={frame} src={source} title={`${title} oynanışı`} sandbox="allow-scripts allow-pointer-lock" allow="fullscreen; gamepad; pointer-lock" referrerPolicy="no-referrer" />
      </div>
    </>}</section>;
}
