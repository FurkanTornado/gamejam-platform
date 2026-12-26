"use client";
import { useEffect, useRef, useState } from "react";
import styles from "./games.module.css";
import { GameCard } from "./game-card";
import { GamePublicView } from "./game-public-view";
type Row = Record<string, any>;
type GameState = { draft: Row; files: Row[]; versions: Row[]; members: Row[]; contest: Row };
async function api(url: string, init?: RequestInit) {
  const response = await fetch(url, init), body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body?.error?.message ?? "İstek tamamlanamadı.");
  return body;
}
function draftDefaults(): Row { return { title: "", shortDescription: "", description: "", genre: "", engine: "", technologies: [], instructions: "", memberTasks: [], videoUrl: "", githubUrl: "", downloadUrl: "", coverFileId: null, screenshotFileIds: [], html5FileId: null, downloadFileId: null }; }
export function GameSubmissionPanel({ slug }: { slug: string }) {
  const [state, setState] = useState<GameState | null>(null), [draft, setDraft] = useState<Row>(draftDefaults()), [message, setMessage] = useState(""), [error, setError] = useState(""), [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false), [remaining, setRemaining] = useState(""), [taskUser, setTaskUser] = useState(""), [taskText, setTaskText] = useState(""), [preview, setPreview] = useState(""), [coverPreview, setCoverPreview] = useState(""), [screenshotPreviews, setScreenshotPreviews] = useState<Record<string, string>>({});
  const uploadRef = useRef<XMLHttpRequest | null>(null), fileRef = useRef<HTMLInputElement | null>(null), keyRef = useRef("");
  const screenshotUrlRefs = useRef<string[]>([]);
  const url = `/api/events/${encodeURIComponent(slug)}/game`;
  async function refresh() {
    const value = await api(url); setState(value); setDraft(value.draft ?? draftDefaults());
  }
  useEffect(() => { refresh().catch((e) => setError(e.message)); }, [slug]);
  useEffect(() => () => { if (coverPreview.startsWith("blob:")) URL.revokeObjectURL(coverPreview); }, [coverPreview]);
  useEffect(() => () => { screenshotUrlRefs.current.forEach((value) => URL.revokeObjectURL(value)); }, []);
  useEffect(() => {
    if (!state?.contest?.endsAt) { setRemaining("Bitiş zamanı belirlenmedi"); return; }
    const offset = Date.parse(state.contest.serverNow) - Date.now();
    const tick = () => { const ms = Date.parse(state.contest.endsAt) - (Date.now() + offset); setRemaining(ms <= 0 ? "Yarışma sona erdi" : `Kalan süre: ${Math.floor(ms / 3600000)} sa ${Math.floor(ms / 60000) % 60} dk ${Math.floor(ms / 1000) % 60} sn`); };
    tick(); const timer = window.setInterval(tick, 1000); return () => window.clearInterval(timer);
  }, [state?.contest?.endsAt, state?.contest?.serverNow]);
  async function run(work: () => Promise<void>, success: string) {
    setBusy(true); setError(""); setMessage("");
    try { await work(); setMessage(success); await refresh(); } catch (e) { setError(e instanceof Error ? e.message : "İstek tamamlanamadı."); } finally { setBusy(false); }
  }
  function upload(file: File, kind: string) {
    setError(""); setMessage(""); setProgress("Yükleme hazırlanıyor…");
    if (kind === "cover") setCoverPreview(URL.createObjectURL(file));
    const xhr = new XMLHttpRequest(); uploadRef.current = xhr;
    xhr.open("POST", `/api/events/${encodeURIComponent(slug)}/game/files`);
    xhr.setRequestHeader("X-Game-File-Kind", kind); xhr.setRequestHeader("X-Original-Name", encodeURIComponent(file.name));
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const pct = Math.floor((event.loaded / event.total) * 100), seconds = Math.max(.1, event.loaded / 1024 / 1024 / 2);
      setProgress(`${pct}% · ${event.loaded.toLocaleString()} / ${event.total.toLocaleString()} bayt · yaklaşık ${Math.max(0, Math.ceil((event.total - event.loaded) / 1024 / 1024 / seconds))} sn kaldı`);
    };
    xhr.onload = () => {
      uploadRef.current = null; setProgress("");
      let body: Row = {}; try { body = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status < 200 || xhr.status >= 300) { setError(body?.error?.message ?? "Dosya yüklenemedi."); return; }
      const id = body.id;
      if (kind === "screenshot") { const previewUrl = URL.createObjectURL(file); screenshotUrlRefs.current.push(previewUrl); setScreenshotPreviews((old) => ({ ...old, [id]: previewUrl })); }
      setMessage(`Dosya alındı · ${body.scanStatus === "clean" ? "tarama temiz" : body.scanStatus}`);
      refresh().then(() => setDraft((old) => kind === "cover" ? { ...old, coverFileId: id } : kind === "screenshot" ? { ...old, screenshotFileIds: [...old.screenshotFileIds, id].slice(0, 6) } : kind === "html5_zip" ? { ...old, html5FileId: id } : kind === "download_zip" ? { ...old, downloadFileId: id } : old)).catch((e) => setError(e.message));
    };
    xhr.onerror = () => { uploadRef.current = null; setProgress(""); setError("Yükleme bağlantısı kesildi."); };
    xhr.onabort = () => { uploadRef.current = null; setProgress(""); setMessage("Yükleme iptal edildi."); };
    xhr.send(file);
  }
  const files = state?.files ?? [];
  const zipFile = files.find((file) => file.kind === "html5_zip"), downloadFile = files.find((file) => file.kind === "download_zip");
  const set = (name: string, value: string) => setDraft((old) => ({ ...old, [name]: value }));
  const publicPreview = {
    slug: "draft-preview", title: draft.title || "Oyun adı", shortDescription: draft.shortDescription, description: draft.description,
    genre: draft.genre, engine: draft.engine, instructions: draft.instructions, eventName: "Oyun taslağı", eventYear: new Date().getFullYear(),
    members: (state?.members ?? []).map((member: Row) => ({ name: member.name, roleType: member.roleType })),
    memberTasks: (draft.memberTasks ?? []).map((task: Row) => ({ name: state?.members.find((member: Row) => member.userId === task.userId)?.name ?? "Takım üyesi", task: task.task })),
    hasCover: Boolean(coverPreview), coverUrl: coverPreview || undefined, hasHtml5: Boolean(draft.html5FileId), hasDownload: Boolean(draft.downloadFileId),
    screenshotCount: (draft.screenshotFileIds ?? []).filter((id: string) => screenshotPreviews[id]).length,
    screenshotUrls: (draft.screenshotFileIds ?? []).map((id: string) => screenshotPreviews[id]).filter(Boolean),
    videoUrl: draft.videoUrl, githubUrl: draft.githubUrl, downloadUrl: draft.downloadUrl,
  };
  function fileButton(file: Row) {
    const selected = draft.coverFileId === file.id || draft.html5FileId === file.id || draft.downloadFileId === file.id || draft.screenshotFileIds.includes(file.id);
    if (file.inVersion) {
      if (!selected) return "Sürümde saklı";
      return <button type="button" onClick={() => { setDraft((old) => ({ ...old, coverFileId: old.coverFileId === file.id ? null : old.coverFileId, html5FileId: old.html5FileId === file.id ? null : old.html5FileId, downloadFileId: old.downloadFileId === file.id ? null : old.downloadFileId, screenshotFileIds: old.screenshotFileIds.filter((id: string) => id !== file.id) })); setMessage("Dosya yeni taslak seçiminden çıkarıldı; önceki sürümde saklı kalır."); }}>Taslak seçimini kaldır</button>;
    }
    return <button type="button" disabled={busy} onClick={() => run(async () => { await api(`/api/events/${encodeURIComponent(slug)}/game/files?fileId=${file.id}`, { method: "DELETE" }); setDraft((old) => ({ ...old, coverFileId: old.coverFileId === file.id ? null : old.coverFileId, html5FileId: old.html5FileId === file.id ? null : old.html5FileId, downloadFileId: old.downloadFileId === file.id ? null : old.downloadFileId, screenshotFileIds: old.screenshotFileIds.filter((id: string) => id !== file.id) })); }, "Dosya kaldırıldı.")}>Kaldır</button>;
  }
  return <section className={`${styles.panel} management-panel`} aria-labelledby="game-submission-heading">
    <p className={styles.eyebrow}>OYUN TESLİMİ</p><h2 id="game-submission-heading">Takım oyunu</h2>
    <p className={styles.muted}>Taslağı kaydedin. Yarışma başladıktan sonra “Teslim et” yeni, değişmez bir sürüm oluşturur. {remaining}</p>
    {message && <p role="status" className={styles.notice}>{message}</p>}{error && <p role="alert" className={styles.error}>{error}</p>}
    {!state ? <p aria-live="polite">Oyun taslağı yükleniyor…</p> : <>
      <div className={styles.formGrid}>
        <label>Oyun adı<input maxLength={120} value={draft.title} onChange={(e) => set("title", e.target.value)} /></label>
        <label>Tür<input maxLength={100} value={draft.genre} onChange={(e) => set("genre", e.target.value)} placeholder="Bulmaca, macera…" /></label>
        <label>Motor<input maxLength={100} value={draft.engine} onChange={(e) => set("engine", e.target.value)} placeholder="Godot, Unity…" /></label>
        <label>Teknolojiler<input value={(draft.technologies ?? []).join(", ")} onChange={(e) => setDraft((old) => ({ ...old, technologies: e.target.value.split(",").map((x: string) => x.trim()).filter(Boolean).slice(0, 20) }))} placeholder="TypeScript, WebGL" /></label>
        <label className={styles.full}>Kısa açıklama<input maxLength={280} value={draft.shortDescription} onChange={(e) => set("shortDescription", e.target.value)} /></label>
        <label className={styles.full}>Açıklama<textarea rows={5} maxLength={10000} value={draft.description} onChange={(e) => set("description", e.target.value)} /></label>
        <label className={styles.full}>Oynanış talimatı<textarea rows={3} maxLength={5000} value={draft.instructions} onChange={(e) => set("instructions", e.target.value)} /></label>
        <label>Video bağlantısı<input type="url" value={draft.videoUrl} onChange={(e) => set("videoUrl", e.target.value)} placeholder="https://…" /></label>
        <label>GitHub deposu<input type="url" value={draft.githubUrl} onChange={(e) => set("githubUrl", e.target.value)} placeholder="https://github.com/…" /></label>
        <label className={styles.full}>Dış indirme bağlantısı<input type="url" value={draft.downloadUrl} onChange={(e) => set("downloadUrl", e.target.value)} placeholder="https://…" /></label>
      </div>
      <div className={styles.uploadGrid}>
        <label>HTML5 ZIP · en çok 200 MB<input ref={fileRef} type="file" accept=".zip,application/zip" onChange={(e) => { const file = e.target.files?.[0]; if (file) upload(file, "html5_zip"); e.currentTarget.value = ""; }} /></label>
        <label>İndirilecek ZIP · en çok 200 MB<input type="file" accept=".zip,application/zip" onChange={(e) => { const file = e.target.files?.[0]; if (file) upload(file, "download_zip"); e.currentTarget.value = ""; }} /></label>
        <label>Kapak görseli · PNG, JPEG veya WebP<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => { const file = e.target.files?.[0]; if (file) upload(file, "cover"); e.currentTarget.value = ""; }} /></label>
        <label>Ekran görüntüsü · en çok 6<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => { const file = e.target.files?.[0]; if (file) upload(file, "screenshot"); e.currentTarget.value = ""; }} /></label>
      </div>
      {progress && <div className={styles.progress}><p role="status">{progress}</p><progress aria-label="Dosya yükleme ilerlemesi" max={100} value={Number(progress.match(/^\d+/)?.[0] ?? 0)} /><button type="button" onClick={() => uploadRef.current?.abort()}>Yüklemeyi iptal et</button></div>}
      {files.length > 0 && <ul className={styles.fileList}>{files.map((file) => <li key={file.id}><span>{file.originalName} · {file.kind} · {(Number(file.byteSize) / 1024 / 1024).toFixed(1)} MB · tarama: {file.scanStatus}{file.inVersion && " · önceki teslimde saklı"}</span>{fileButton(file)}</li>)}</ul>}
      <div className={styles.formGrid}>
        <label>Üye görevi<select value={taskUser} onChange={(e) => setTaskUser(e.target.value)}><option value="">Üye seçin</option>{state.members.map((member: Row) => <option key={member.userId} value={member.userId}>{member.name}</option>)}</select></label>
        <label>Görev<input value={taskText} maxLength={500} onChange={(e) => setTaskText(e.target.value)} /></label>
        <button type="button" className={styles.secondary} onClick={() => { if (!taskUser || !taskText.trim()) return; setDraft((old) => ({ ...old, memberTasks: [...old.memberTasks.filter((task: Row) => task.userId !== taskUser), { userId: taskUser, task: taskText.trim() }] })); setTaskText(""); }}>Görevi ekle</button>
      </div>
      {(draft.memberTasks ?? []).map((task: Row) => <p key={task.userId}>{state.members.find((member: Row) => member.userId === task.userId)?.name}: {task.task} <button type="button" onClick={() => setDraft((old) => ({ ...old, memberTasks: old.memberTasks.filter((item: Row) => item.userId !== task.userId) }))}>Kaldır</button></p>)}
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} disabled={busy || Boolean(progress)} onClick={() => run(async () => { await api(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft) }); }, "Oyun taslağı kaydedildi.")}>Taslağı kaydet</button>
        <button type="button" className={styles.button} disabled={busy || Boolean(progress)} onClick={() => run(async () => { if (!keyRef.current) keyRef.current = crypto.randomUUID(); await api(`/api/events/${encodeURIComponent(slug)}/game/submit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ submissionKey: keyRef.current }) }); keyRef.current = ""; }, "Yeni oyun sürümü teslim edildi.")}>Teslim et</button>
      </div>
      {state.versions.length > 0 && <section className={styles.section}><h3>Teslim geçmişi</h3><ul className={styles.fileList}>{state.versions.map((version: Row) => <li key={version.id}><span>v{version.versionNumber} · {new Date(version.submittedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}</span>{version.hasHtml5 && <button type="button" onClick={async () => { try { const { token } = await api(`/api/events/${encodeURIComponent(slug)}/game/preview/${version.id}`, { method: "POST" }); setPreview(`/api/game-content/${version.id}/p_${token}/index.html`); } catch (e) { setError(e instanceof Error ? e.message : "Ön izleme açılamadı."); } }}>Ön izleme</button>}</li>)}</ul></section>}
      <details className={styles.section}><summary>Oyun kartı ve sayfa ön izlemesi</summary><p className={styles.muted}>Aynı oyun kartı ve sayfa bileşenleri bu taslakla doldurulur.</p><div className={styles.previewGrid}><GameCard game={publicPreview} preview /><GamePublicView game={publicPreview} preview /></div></details>
      {preview && <section className={styles.section}><h3>Ön izleme</h3><button type="button" className={styles.secondary} onClick={() => setPreview("")}>Ön izlemeyi kapat</button><div className={styles.screen}><iframe title="Oyun ön izlemesi" src={preview} sandbox="allow-scripts allow-pointer-lock" allow="fullscreen; gamepad; pointer-lock" referrerPolicy="no-referrer" /></div></section>}
    </>}
  </section>;
}
