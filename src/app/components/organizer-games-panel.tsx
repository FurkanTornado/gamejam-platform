"use client";
import { useState } from "react";
import styles from "./games.module.css";
type Row = Record<string, any>;
async function post(url: string, body: Row) {
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result?.error?.message ?? "İşlem tamamlanamadı.");
  return result;
}
export function OrganizerGamesPanel({ slug, initial }: { slug: string; initial: Row }) {
  const [state, setState] = useState(initial), [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [error, setError] = useState(""), [selected, setSelected] = useState<Record<string, string>>({}), [reasons, setReasons] = useState<Record<string, string>>({}), [preview, setPreview] = useState("");
  const url = `/api/organizer/events/${encodeURIComponent(slug)}/games`;
  const versions = (gameId: string) => state.versions.filter((version: Row) => version.gameId === gameId);
  async function action(body: Row, success: string) {
    setBusy(true); setError(""); setMessage("");
    try { await post(url, body); const response = await fetch(url); if (!response.ok) throw new Error("Oyun durumu yenilenemedi."); setState(await response.json()); setMessage(success); }
    catch (e) { setError(e instanceof Error ? e.message : "İşlem tamamlanamadı."); }
    finally { setBusy(false); }
  }
  async function openPreview(versionId: string) {
    try { const response = await fetch(`/api/events/${encodeURIComponent(slug)}/game/preview/${versionId}`, { method: "POST" }); const value = await response.json(); if (!response.ok) throw new Error(value?.error?.message); setPreview(`/api/game-content/${versionId}/p_${value.token}/index.html`); }
    catch (e) { setError(e instanceof Error ? e.message : "Ön izleme açılamadı."); }
  }
  return <main id="icerik" tabIndex={-1} className={`${styles.page} management-panel`}>
    <p className={styles.eyebrow}>ORGANİZATÖR</p><h1>Oyun teslimleri</h1>
    <p className={styles.muted}>{state.contest?.endsAt ? `Bitiş: ${new Date(state.contest.endsAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}` : "Yarışma bitiş zamanı belirlenmedi."}</p>
    {message && <p role="status" className={styles.notice}>{message}</p>}{error && <p role="alert" className={styles.error}>{error}</p>}
    <button className={styles.button} type="button" disabled={busy || !state.contest?.ended} onClick={() => action({ action: "pin-all" }, "Takımların son geçerli sürümü sabitlendi.")}>Bütün takımların son sürümünü sabitle</button>
    <div className={styles.organizerList}>{state.teams.map((team: Row) => {
      const history = team.gameId ? versions(team.gameId) : [];
      const chosen = selected[team.gameId] ?? team.latestVersionId ?? "";
      const current = history.find((version: Row) => version.id === team.publishedVersionId);
      return <section className={styles.organizerCard} key={team.teamId}>
        <div className={styles.organizerHeading}><div><p className={styles.eyebrow}>{team.teamName}</p><h2>{team.gameId ? team.slug : "Oyun taslağı yok"}</h2></div><span className={styles.statusBadge}>{team.latestVersionId ? `Son sürüm v${team.latestVersionNumber}` : "Eksik teslim"}</span></div>
        {team.latestVersionId && <p className={styles.muted}>Gönderim: {new Date(team.latestSubmittedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })} · Dosya: {team.fileCount} · Tarama: {team.scanStatus}</p>}
        {history.length > 0 && <>
          <ul className={styles.fileList}>{history.map((version: Row) => <li key={version.id}><span>v{version.versionNumber} · {new Date(version.submittedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })} · {version.clean ? "temiz" : "tarama kapalı / hata"}{team.pinnedVersionId === version.id ? " · jüri sürümü" : ""}{team.publishedVersionId === version.id ? " · yayımlandı" : ""}</span><span className={styles.actionsInline}>{version.snapshot?.files?.length && <button type="button" onClick={() => openPreview(version.id)}>Ön izleme</button>}{version.clean && <button type="button" disabled={busy || !state.contest?.ended} onClick={() => action({ action: "publish", gameId: team.gameId, versionId: version.id }, "Oyun yayımlandı; takım üyelerine bildirim kuyruğa alındı.")}>Yayımla</button>}</span></li>)}</ul>
          <div className={styles.pinRow}><label>Jüri sürümü<select value={chosen} onChange={(e) => setSelected((old) => ({ ...old, [team.gameId]: e.target.value }))}>{history.map((version: Row) => <option key={version.id} value={version.id}>v{version.versionNumber}{version.clean ? "" : " · tarama uygun değil"}</option>)}</select></label><label>Değişiklik gerekçesi<input value={reasons[team.gameId] ?? ""} onChange={(e) => setReasons((old) => ({ ...old, [team.gameId]: e.target.value }))} /></label><button className={styles.secondary} type="button" disabled={busy || !state.contest?.ended} onClick={() => action({ action: "pin", teamId: team.teamId, versionId: chosen, reason: reasons[team.gameId] }, "Jüri sürümü değiştirildi ve geçmişe eklendi.")}>Tek takım sürümünü sabitle</button></div>
        </>}
        {current && <div className={styles.pinRow}><label>Yayından kaldırma gerekçesi<input value={reasons[`unpublish-${team.gameId}`] ?? ""} onChange={(e) => setReasons((old) => ({ ...old, [`unpublish-${team.gameId}`]: e.target.value }))} /></label><button className={styles.secondary} type="button" disabled={busy} onClick={() => action({ action: "unpublish", gameId: team.gameId, versionId: current.id, reason: reasons[`unpublish-${team.gameId}`] }, "Oyun yayından kaldırıldı; takım üyelerine bildirim kuyruğa alındı.")}>Yayından kaldır</button></div>}
      </section>;
    })}</div>
    {preview && <section className={styles.section}><h2>Oyun ön izlemesi</h2><button className={styles.secondary} type="button" onClick={() => setPreview("")}>Ön izlemeyi kapat</button><div className={styles.screen}><iframe title="Organizatör oyun ön izlemesi" src={preview} sandbox="allow-scripts allow-pointer-lock" allow="fullscreen; gamepad; pointer-lock" referrerPolicy="no-referrer" /></div></section>}
  </main>;
}
