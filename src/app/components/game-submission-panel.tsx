"use client";
import { useEffect, useRef, useState } from "react";
import styles from "./games.module.css";
import { GameCard } from "./game-card";
import { GamePublicView } from "./game-public-view";
import { formatGameFileKind, formatGameScanStatus } from "@/lib/games/game-labels";
import { differingFields, keepAvailableFileSelections, mergeDraft } from "@/lib/forms/conflict-merge";

type Row = Record<string, any>;
type GameState = { draft: Row; draftRevision?: number; files: Row[]; versions: Row[]; members: Row[]; contest: Row };
type ConflictState = {
  baseDraft: Row;
  serverDraft: Row;
  serverRevision: number;
  availableFileIds: string[];
};

class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const DRAFT_FIELD_LABELS: [string, string][] = [
  ["title", "Oyun adı"],
  ["shortDescription", "Kısa açıklama"],
  ["description", "Açıklama"],
  ["genre", "Tür"],
  ["engine", "Motor"],
  ["technologies", "Teknolojiler"],
  ["instructions", "Oynanış talimatı"],
  ["memberTasks", "Üye görevleri"],
  ["videoUrl", "Video bağlantısı"],
  ["githubUrl", "GitHub deposu"],
  ["downloadUrl", "Dış indirme bağlantısı"],
  ["coverFileId", "Kapak görseli"],
  ["screenshotFileIds", "Ekran görüntüleri"],
  ["html5FileId", "HTML5 ZIP"],
  ["downloadFileId", "İndirilecek ZIP"],
];

function isDraftConflictError(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 409 && error.message.includes("Takım arkadaşın taslağı değiştirdi");
}

async function api(url: string, init?: RequestInit) {
  const response = await fetch(url, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(body?.error?.message ?? "İstek tamamlanamadı.", response.status, body?.error?.code);
  }
  return body;
}

function draftDefaults(): Row {
  return {
    title: "",
    shortDescription: "",
    description: "",
    genre: "",
    engine: "",
    technologies: [],
    instructions: "",
    memberTasks: [],
    videoUrl: "",
    githubUrl: "",
    downloadUrl: "",
    coverFileId: null,
    screenshotFileIds: [],
    html5FileId: null,
    downloadFileId: null,
  };
}

function parseTechnologies(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 20);
}

export function GameSubmissionPanel({ slug }: { slug: string }) {
  const [state, setState] = useState<GameState | null>(null);
  const [draft, setDraft] = useState<Row>(draftDefaults());
  const [techInput, setTechInput] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState("");
  const [clockEnded, setClockEnded] = useState(false);
  const [taskUser, setTaskUser] = useState("");
  const [taskText, setTaskText] = useState("");
  const [preview, setPreview] = useState("");
  const [conflict, setConflict] = useState<ConflictState | null>(null);

  const initializedRef = useRef(false);
  const draftBaseRef = useRef<Row>(draftDefaults());
  const draftRevisionRef = useRef(0);
  const uploadRef = useRef<XMLHttpRequest | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const submittedKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);

  const url = `/api/events/${encodeURIComponent(slug)}/game`;

  function applyServerDraft(serverDraft: Row, nextRevision: number) {
    setDraft(serverDraft);
    setTechInput(Array.isArray(serverDraft.technologies) ? serverDraft.technologies.join(", ") : "");
    draftBaseRef.current = serverDraft;
    draftRevisionRef.current = nextRevision;
  }

  async function refresh(options?: { initializeDraft?: boolean }) {
    const value = await api(url);
    setState(value);
    setConflict((current) =>
      current ? { ...current, availableFileIds: (value.files ?? []).map((file: Row) => file.id) } : current,
    );
    if (options?.initializeDraft || !initializedRef.current) {
      applyServerDraft(value.draft ?? draftDefaults(), Number(value.draftRevision ?? 0));
      setConflict(null);
      initializedRef.current = true;
    }
    return value;
  }

  async function handleDraftConflict() {
    const baseDraft = draftBaseRef.current;
    try {
      const latest = await api(url);
      setState(latest);
      const serverDraft = latest.draft ?? draftDefaults();
      const serverRevision = Number(latest.draftRevision ?? 0);
      setConflict({
        baseDraft,
        serverDraft,
        serverRevision,
        availableFileIds: (latest.files ?? []).map((file: Row) => file.id),
      });
    } catch {
      const serverDraft = state?.draft ?? draftDefaults();
      setConflict({
        baseDraft,
        serverDraft,
        serverRevision: draftRevisionRef.current,
        availableFileIds: (state?.files ?? []).map((file: Row) => file.id),
      });
    }
    setError("Takım arkadaşın taslağı değiştirdi. Yazdığın bilgiler silinmedi.");
  }

  useEffect(() => {
    initializedRef.current = false;
    refresh({ initializeDraft: true }).catch((e) => setError(e instanceof Error ? e.message : "Oyun taslağı yüklenemedi."));
  }, [slug]);

  useEffect(() => {
    if (!state?.contest?.endsAt) {
      setRemaining("Bitiş zamanı belirlenmedi");
      setClockEnded(Boolean(state?.contest?.ended));
      return;
    }
    const serverMs = Date.parse(state.contest.serverNow);
    const offset = Number.isFinite(serverMs) ? serverMs - Date.now() : 0;
    const tick = () => {
      const ms = Date.parse(state.contest.endsAt) - (Date.now() + offset);
      if (ms <= 0) {
        setRemaining("Yarışma sona erdi");
        setClockEnded(true);
      } else {
        setRemaining(
          `Kalan süre: ${Math.floor(ms / 3600000)} sa ${Math.floor(ms / 60000) % 60} dk ${Math.floor(ms / 1000) % 60} sn`,
        );
        setClockEnded(false);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [state?.contest?.endsAt, state?.contest?.serverNow, state?.contest?.ended]);

  const contestEnded = Boolean(state?.contest?.ended) || clockEnded;
  const locked = contestEnded || busy || Boolean(progress);

  function buildPayload(): Row {
    return {
      ...draft,
      technologies: parseTechnologies(techInput),
    };
  }

  async function run(work: () => Promise<string>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const success = await work();
      setMessage(success);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "İstek tamamlanamadı.");
    } finally {
      setBusy(false);
    }
  }

  function upload(file: File, kind: string) {
    if (contestEnded) {
      setError("Yarışma sona erdiği için dosya yüklenemez.");
      return;
    }
    setError("");
    setMessage("");
    setProgress("Yükleme hazırlanıyor…");
    const xhr = new XMLHttpRequest();
    uploadRef.current = xhr;
    xhr.open("POST", `/api/events/${encodeURIComponent(slug)}/game/files`);
    xhr.setRequestHeader("X-Game-File-Kind", kind);
    xhr.setRequestHeader("X-Original-Name", encodeURIComponent(file.name));
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      const pct = Math.floor((event.loaded / event.total) * 100);
      const seconds = Math.max(0.1, event.loaded / 1024 / 1024 / 2);
      setProgress(
        `${pct}% · ${event.loaded.toLocaleString("tr-TR")} / ${event.total.toLocaleString("tr-TR")} bayt · yaklaşık ${Math.max(0, Math.ceil((event.total - event.loaded) / 1024 / 1024 / seconds))} sn kaldı`,
      );
    };
    xhr.onload = () => {
      uploadRef.current = null;
      setProgress("");
      let body: Row = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* ignore invalid JSON */
      }
      if (xhr.status < 200 || xhr.status >= 300) {
        setError(body?.error?.message ?? "Dosya yüklenemedi.");
        return;
      }
      const id = body.id as string;
      setConflict((current) =>
        current ? { ...current, availableFileIds: [...new Set([...current.availableFileIds, id])] } : current,
      );
      setDraft((old) =>
        kind === "cover"
          ? { ...old, coverFileId: id }
          : kind === "screenshot"
            ? { ...old, screenshotFileIds: [...(old.screenshotFileIds ?? []).filter((item: string) => item !== id), id].slice(0, 6) }
            : kind === "html5_zip"
              ? { ...old, html5FileId: id }
              : kind === "download_zip"
                ? { ...old, downloadFileId: id }
                : old,
      );
      setMessage(`Dosya alındı · tarama: ${formatGameScanStatus(body.scanStatus)}`);
      refresh().catch((e) => setError(e instanceof Error ? e.message : "Dosya listesi yenilenemedi."));
    };
    xhr.onerror = () => {
      uploadRef.current = null;
      setProgress("");
      setError("Yükleme bağlantısı kesildi.");
    };
    xhr.onabort = () => {
      uploadRef.current = null;
      setProgress("");
      setMessage("Yükleme iptal edildi.");
    };
    xhr.send(file);
  }

  async function saveDraft(overrideRevision?: number, payloadOverride?: Row) {
    setBusy(true);
    setError("");
    setMessage("");
    const payload = payloadOverride ?? buildPayload();
    const expectedRevision = overrideRevision ?? draftRevisionRef.current;
    try {
      const saved = await api(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, draftRevision: expectedRevision }),
      });
      if (typeof saved.draftRevision === "number") {
        draftRevisionRef.current = saved.draftRevision;
      }
      draftBaseRef.current = payload;
      setConflict(null);
      setMessage("Oyun taslağı kaydedildi.");
      await refresh();
    } catch (e) {
      if (isDraftConflictError(e)) {
        await handleDraftConflict();
      } else {
        setError(e instanceof Error ? e.message : "İstek tamamlanamadı.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitGame() {
    setBusy(true);
    setError("");
    setMessage("");
    const payload = buildPayload();
    try {
      const saved = await api(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, draftRevision: draftRevisionRef.current }),
      });
      const currentRevision =
        typeof saved.draftRevision === "number" ? saved.draftRevision : draftRevisionRef.current;
      draftRevisionRef.current = currentRevision;
      draftBaseRef.current = payload;
      setConflict(null);

      const fingerprint = JSON.stringify(payload);
      let key: string;
      if (submittedKeyRef.current?.fingerprint === fingerprint) {
        key = submittedKeyRef.current.key;
      } else {
        key = crypto.randomUUID();
        submittedKeyRef.current = { fingerprint, key };
      }
      const result = await api(`/api/events/${encodeURIComponent(slug)}/game/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionKey: key, draftRevision: currentRevision }),
      });
      setMessage(
        result.repeated
          ? `Bu teslim daha önce kaydedildi (v${result.versionNumber}); yeni sürüm oluşturulmadı.`
          : `Yeni oyun sürümü teslim edildi (v${result.versionNumber}).`,
      );
      await refresh();
    } catch (e) {
      if (isDraftConflictError(e)) {
        await handleDraftConflict();
      } else {
        setError(e instanceof Error ? e.message : "İstek tamamlanamadı.");
      }
    } finally {
      setBusy(false);
    }
  }

  function saveMergedConflict() {
    if (!conflict) return;
    const localDraft = buildPayload();
    const mergedDraft = keepAvailableFileSelections(
      mergeDraft(conflict.baseDraft, localDraft, conflict.serverDraft),
      new Set(conflict.availableFileIds),
    );
    draftBaseRef.current = conflict.serverDraft;
    draftRevisionRef.current = conflict.serverRevision;
    setDraft(mergedDraft);
    setTechInput(Array.isArray(mergedDraft.technologies) ? mergedDraft.technologies.join(", ") : "");
    setConflict(null);
    setError("");
    void saveDraft(conflict.serverRevision, mergedDraft);
  }

  function displayConflictValue(key: string, value: unknown): string {
    const fileName = (id: string) => state?.files.find((file: Row) => file.id === id)?.originalName ?? "Dosya bulunamadı";
    if (key === "memberTasks") {
      if (!Array.isArray(value) || value.length === 0) return "Görev yok";
      return value
        .map((task: Row) => {
          const member = state?.members.find((item: Row) => item.userId === task.userId);
          return `${member?.name ?? "Takım üyesi"}: ${task.task || "Görev yok"}`;
        })
        .join(" · ");
    }
    if (key === "screenshotFileIds") {
      return Array.isArray(value) && value.length > 0 ? value.map((id) => fileName(String(id))).join(", ") : "Seçilmedi";
    }
    if (["coverFileId", "html5FileId", "downloadFileId"].includes(key)) {
      return typeof value === "string" ? fileName(value) : "Seçilmedi";
    }
    if (Array.isArray(value)) return value.length > 0 ? value.join(", ") : "Boş";
    return value === null || value === undefined || value === "" ? "Boş" : String(value);
  }

  const files = state?.files ?? [];
  const currentConflictDraft = conflict ? buildPayload() : null;
  const conflictDiffFields = conflict && currentConflictDraft ? differingFields(currentConflictDraft, conflict.serverDraft) : [];
  const set = (name: string, value: string) => setDraft((old) => ({ ...old, [name]: value }));
  const mediaBase = `/api/events/${encodeURIComponent(slug)}/game/files`;
  const coverUrl = draft.coverFileId ? `${mediaBase}/${encodeURIComponent(draft.coverFileId)}` : undefined;
  const screenshotUrls = (draft.screenshotFileIds ?? []).map(
    (id: string) => `${mediaBase}/${encodeURIComponent(id)}`,
  );

  const publicPreview = {
    slug: "draft-preview",
    title: draft.title || "Oyun adı",
    shortDescription: draft.shortDescription,
    description: draft.description,
    genre: draft.genre,
    engine: draft.engine,
    technologies: parseTechnologies(techInput),
    instructions: draft.instructions,
    eventName: "Oyun taslağı",
    eventYear: new Date().getFullYear(),
    members: (state?.members ?? []).map((member: Row) => ({ name: member.name, roleType: member.roleType })),
    memberTasks: (draft.memberTasks ?? []).map((task: Row) => ({
      name: state?.members.find((member: Row) => member.userId === task.userId)?.name ?? "Takım üyesi",
      task: task.task,
    })),
    hasCover: Boolean(coverUrl),
    coverUrl,
    hasHtml5: Boolean(draft.html5FileId),
    hasDownload: Boolean(draft.downloadFileId),
    screenshotCount: screenshotUrls.length,
    screenshotUrls,
    videoUrl: draft.videoUrl,
    githubUrl: draft.githubUrl,
    downloadUrl: draft.downloadUrl,
  };

  function selectFile(file: Row) {
    setError("");
    if (file.kind === "cover") {
      setDraft((old) => ({ ...old, coverFileId: file.id }));
    } else if (file.kind === "html5_zip") {
      setDraft((old) => ({ ...old, html5FileId: file.id }));
    } else if (file.kind === "download_zip") {
      setDraft((old) => ({ ...old, downloadFileId: file.id }));
    } else if (file.kind === "screenshot") {
      const existing: string[] = Array.isArray(draft.screenshotFileIds) ? draft.screenshotFileIds : [];
      if (!existing.includes(file.id) && existing.length >= 6) {
        setError("En çok 6 ekran görüntüsü seçilebilir.");
        return;
      }
      setDraft((old) => ({
        ...old,
        screenshotFileIds: [...(old.screenshotFileIds ?? []).filter((item: string) => item !== file.id), file.id].slice(0, 6),
      }));
    }
    setMessage("Dosya taslakta seçildi; kaydetmek için “Taslağı kaydet” düğmesine basın.");
  }

  function fileButton(file: Row) {
    const selected =
      draft.coverFileId === file.id ||
      draft.html5FileId === file.id ||
      draft.downloadFileId === file.id ||
      (draft.screenshotFileIds ?? []).includes(file.id);
    if (!selected) {
      return (
        <span className={styles.actionsInline}>
          {file.scanStatus === "clean" && (
            <button type="button" className={styles.secondary} disabled={locked} onClick={() => selectFile(file)}>
              Taslakta seç
            </button>
          )}
          {file.inVersion ? (
            <span className={styles.muted}>Sürümde saklı</span>
          ) : (
            <button
              type="button"
              disabled={locked}
              onClick={() =>
                run(async () => {
                  const result = await api(`${mediaBase}?fileId=${encodeURIComponent(file.id)}`, { method: "DELETE" });
                  if (
                    result?.draftChanged &&
                    typeof result.draftRevision === "number" &&
                    draftRevisionRef.current === result.draftRevision - 1
                  ) {
                    draftRevisionRef.current = result.draftRevision;
                  }
                  return "Dosya kaldırıldı.";
                })
              }
            >
              Kaldır
            </button>
          )}
        </span>
      );
    }
    if (file.inVersion) {
      return (
        <button
          type="button"
          disabled={locked}
          onClick={() => {
            setDraft((old) => ({
              ...old,
              coverFileId: old.coverFileId === file.id ? null : old.coverFileId,
              html5FileId: old.html5FileId === file.id ? null : old.html5FileId,
              downloadFileId: old.downloadFileId === file.id ? null : old.downloadFileId,
              screenshotFileIds: (old.screenshotFileIds ?? []).filter((id: string) => id !== file.id),
            }));
            setMessage("Dosya yeni taslak seçiminden çıkarıldı; önceki sürümde saklı kalır.");
          }}
        >
          Taslak seçimini kaldır
        </button>
      );
    }
    return (
      <button
        type="button"
        disabled={locked}
        onClick={() =>
          run(async () => {
            const result = await api(`${mediaBase}?fileId=${encodeURIComponent(file.id)}`, { method: "DELETE" });
            if (
              result?.draftChanged &&
              typeof result.draftRevision === "number" &&
              draftRevisionRef.current === result.draftRevision - 1
            ) {
              draftRevisionRef.current = result.draftRevision;
            }
            setDraft((old) => ({
              ...old,
              coverFileId: old.coverFileId === file.id ? null : old.coverFileId,
              html5FileId: old.html5FileId === file.id ? null : old.html5FileId,
              downloadFileId: old.downloadFileId === file.id ? null : old.downloadFileId,
              screenshotFileIds: (old.screenshotFileIds ?? []).filter((id: string) => id !== file.id),
            }));
            return "Dosya kaldırıldı.";
          })
        }
      >
        Kaldır
      </button>
    );
  }

  return (
    <section className={`${styles.panel} management-panel`} aria-labelledby="game-submission-heading">
      <p className={styles.eyebrow}>OYUN TESLİMİ</p>
      <h2 id="game-submission-heading">Takım oyunu</h2>
      <p className={styles.muted}>
        Taslağı kaydedin. Yarışma başladıktan sonra “Teslim et” önce ekrandaki taslağı kaydeder, sonra yeni ve değişmez bir sürüm oluşturur. {remaining}
      </p>
      {contestEnded && (
        <p role="status" className={styles.notice}>
          Yarışma sona erdiği için oyun bilgileri, dosyalar ve teslimler artık değiştirilemez.
        </p>
      )}
      {message && <p role="status" className={styles.notice}>{message}</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {conflict && (
        <div role="alert" className={styles.conflictBox}>
          <p className={styles.conflictTitle}>Takım arkadaşın taslağı değiştirdi.</p>
          <p className={styles.muted}>
            {conflictDiffFields.length > 0
              ? "Farklı alanların iki kaydını karşılaştırın."
              : "Taslak sürümü değişti. Yazdıkların korunuyor."}
          </p>
          {conflictDiffFields.length > 0 && (
            <div className={styles.conflictValues}>
              {conflictDiffFields.map((key) => (
                <div className={styles.conflictField} key={key}>
                  <strong>{DRAFT_FIELD_LABELS.find(([field]) => field === key)?.[1] ?? key}</strong>
                  <div>
                    <span>Sizinki</span>
                    <p>{displayConflictValue(key, currentConflictDraft?.[key])}</p>
                  </div>
                  <div>
                    <span>Güncel kayıt</span>
                    <p>{displayConflictValue(key, conflict.serverDraft[key])}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className={styles.actionsInline}>
            <button
              type="button"
              className={styles.secondary}
              disabled={locked}
              onClick={() => {
                applyServerDraft(conflict.serverDraft, conflict.serverRevision);
                setConflict(null);
                setError("");
                setMessage("Güncel taslak alındı.");
              }}
            >
              Güncel taslağı al
            </button>
            <button
              type="button"
              className={styles.button}
              disabled={locked}
              onClick={saveMergedConflict}
            >
              Yalnız benim değiştirdiklerimi kaydet
            </button>
          </div>
        </div>
      )}
      {!state ? (
        <p aria-live="polite">Oyun taslağı yükleniyor…</p>
      ) : (
        <>
          <div className={styles.formGrid}>
            <label>
              Oyun adı
              <input maxLength={120} disabled={contestEnded} value={draft.title} onChange={(e) => set("title", e.target.value)} />
            </label>
            <label>
              Tür
              <input maxLength={100} disabled={contestEnded} value={draft.genre} onChange={(e) => set("genre", e.target.value)} placeholder="Bulmaca, macera…" />
            </label>
            <label>
              Motor
              <input maxLength={100} disabled={contestEnded} value={draft.engine} onChange={(e) => set("engine", e.target.value)} placeholder="Godot, Unity…" />
            </label>
            <label>
              Teknolojiler
              <input
                disabled={contestEnded}
                value={techInput}
                onChange={(e) => setTechInput(e.target.value)}
                placeholder="Godot, Blender, TypeScript"
              />
            </label>
            <label className={styles.full}>
              Kısa açıklama
              <input maxLength={280} disabled={contestEnded} value={draft.shortDescription} onChange={(e) => set("shortDescription", e.target.value)} />
            </label>
            <label className={styles.full}>
              Açıklama
              <textarea rows={5} maxLength={10000} disabled={contestEnded} value={draft.description} onChange={(e) => set("description", e.target.value)} />
            </label>
            <label className={styles.full}>
              Oynanış talimatı
              <textarea rows={3} maxLength={5000} disabled={contestEnded} value={draft.instructions} onChange={(e) => set("instructions", e.target.value)} />
            </label>
            <label>
              Video bağlantısı
              <input type="url" disabled={contestEnded} value={draft.videoUrl} onChange={(e) => set("videoUrl", e.target.value)} placeholder="https://…" />
            </label>
            <label>
              GitHub deposu
              <input type="url" disabled={contestEnded} value={draft.githubUrl} onChange={(e) => set("githubUrl", e.target.value)} placeholder="https://github.com/…" />
            </label>
            <label className={styles.full}>
              Dış indirme bağlantısı
              <input type="url" disabled={contestEnded} value={draft.downloadUrl} onChange={(e) => set("downloadUrl", e.target.value)} placeholder="https://…" />
            </label>
          </div>
          <div className={styles.uploadGrid}>
            <p className="teacher-only-hint">Gerçek virüs taraması yapılmaz.</p>
            <label>
              HTML5 ZIP · en çok 200 MB
              <input
                ref={fileRef}
                type="file"
                disabled={locked}
                accept=".zip,application/zip"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) upload(file, "html5_zip");
                  e.currentTarget.value = "";
                }}
              />
            </label>
            <label>
              İndirilecek ZIP · en çok 200 MB
              <input
                type="file"
                disabled={locked}
                accept=".zip,application/zip"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) upload(file, "download_zip");
                  e.currentTarget.value = "";
                }}
              />
            </label>
            <label>
              Kapak görseli · PNG, JPEG veya WebP
              <input
                type="file"
                disabled={locked}
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) upload(file, "cover");
                  e.currentTarget.value = "";
                }}
              />
            </label>
            <label>
              Ekran görüntüsü · en çok 6
              <input
                type="file"
                disabled={locked}
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) upload(file, "screenshot");
                  e.currentTarget.value = "";
                }}
              />
            </label>
          </div>
          {progress && (
            <div className={styles.progress}>
              <p role="status">{progress}</p>
              <progress aria-label="Dosya yükleme ilerlemesi" max={100} value={Number(progress.match(/^\d+/)?.[0] ?? 0)} />
              <button type="button" className={styles.secondary} onClick={() => uploadRef.current?.abort()}>
                Yüklemeyi iptal et
              </button>
            </div>
          )}
          {files.length > 0 && (
            <ul className={styles.fileList}>
              {files.map((file) => (
                <li key={file.id}>
                  <span>
                    {file.originalName} · {formatGameFileKind(file.kind)} · {(Number(file.byteSize) / 1024 / 1024).toFixed(1)} MB · tarama: {formatGameScanStatus(file.scanStatus)}
                    {file.inVersion && " · önceki teslimde saklı"}
                  </span>
                  {fileButton(file)}
                </li>
              ))}
            </ul>
          )}
          <div className={styles.formGrid}>
            <label>
              Üye görevi
              <select disabled={contestEnded} value={taskUser} onChange={(e) => setTaskUser(e.target.value)}>
                <option value="">Üye seçin</option>
                {state.members.map((member: Row) => (
                  <option key={member.userId} value={member.userId}>{member.name}</option>
                ))}
              </select>
            </label>
            <label>
              Görev
              <input disabled={contestEnded} value={taskText} maxLength={500} onChange={(e) => setTaskText(e.target.value)} />
            </label>
            <button
              type="button"
              className={styles.secondary}
              disabled={contestEnded}
              onClick={() => {
                if (!taskUser || !taskText.trim()) return;
                setDraft((old) => ({
                  ...old,
                  memberTasks: [...(old.memberTasks ?? []).filter((task: Row) => task.userId !== taskUser), { userId: taskUser, task: taskText.trim() }],
                }));
                setTaskText("");
              }}
            >
              Görevi ekle
            </button>
          </div>
          {(draft.memberTasks ?? []).map((task: Row) => (
            <p key={task.userId}>
              {state.members.find((member: Row) => member.userId === task.userId)?.name}: {task.task}{" "}
              <button
                type="button"
                disabled={contestEnded}
                onClick={() =>
                  setDraft((old) => ({
                    ...old,
                    memberTasks: (old.memberTasks ?? []).filter((item: Row) => item.userId !== task.userId),
                  }))
                }
              >
                Kaldır
              </button>
            </p>
          ))}
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} disabled={locked} onClick={() => saveDraft()}>
              Taslağı kaydet
            </button>
            <button type="button" className={styles.button} disabled={locked} onClick={submitGame}>
              Teslim et
            </button>
          </div>
          {state.versions.length > 0 && (
            <section className={styles.section}>
              <h3>Teslim geçmişi</h3>
              <ul className={styles.fileList}>
                {state.versions.map((version: Row) => (
                  <li key={version.id}>
                    <span>
                      v{version.versionNumber} · {new Date(version.submittedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}
                    </span>
                    {version.hasHtml5 && (
                      <button
                        type="button"
                        className={styles.secondary}
                        onClick={async () => {
                          try {
                            const { token } = await api(`/api/events/${encodeURIComponent(slug)}/game/preview/${version.id}`, {
                              method: "POST",
                            });
                            setPreview(`/api/game-content/${version.id}/p_${token}/index.html`);
                          } catch (e) {
                            setError(e instanceof Error ? e.message : "Ön izleme açılamadı.");
                          }
                        }}
                      >
                        Ön izleme
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <details className={styles.section}>
            <summary>Oyun kartı ve sayfa ön izlemesi</summary>
            <p className={styles.muted}>Aynı oyun kartı ve sayfa bileşenleri bu taslakla doldurulur.</p>
            <div className={styles.previewGrid}>
              <GameCard game={publicPreview} preview />
              <GamePublicView game={publicPreview} preview headingLevel={2} />
            </div>
          </details>
          {preview && (
            <section className={styles.section}>
              <h3>Ön izleme</h3>
              <button type="button" className={styles.secondary} onClick={() => setPreview("")}>
                Ön izlemeyi kapat
              </button>
              <div className={styles.screen}>
                <iframe
                  title="Oyun ön izlemesi"
                  src={preview}
                  sandbox="allow-scripts allow-pointer-lock"
                  allow="fullscreen; gamepad"
                  referrerPolicy="no-referrer"
                />
              </div>
            </section>
          )}
        </>
      )}
    </section>
  );
}
