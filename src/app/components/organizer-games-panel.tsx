"use client";
import { useState } from "react";
import styles from "./games.module.css";
import { GamePublicView } from "./game-public-view";
import { formatGameFileKind, formatGameScanStatus } from "@/lib/games/game-labels";

type Row = Record<string, any>;

async function post(url: string, body: Row) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result?.error?.message ?? "İşlem tamamlanamadı.");
  return result;
}

export function OrganizerGamesPanel({ slug, initial }: { slug: string; initial: Row }) {
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState("");
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const [openDetails, setOpenDetails] = useState<Record<string, boolean>>({});

  const url = `/api/organizer/events/${encodeURIComponent(slug)}/games`;
  const versions = (gameId: string) => state.versions.filter((version: Row) => version.gameId === gameId);

  async function ensureToken(versionId: string): Promise<string> {
    if (tokens[versionId]) return tokens[versionId];
    const response = await fetch(`/api/events/${encodeURIComponent(slug)}/game/preview/${versionId}`, { method: "POST" });
    const value = await response.json().catch(() => ({}));
    if (!response.ok || !value?.token) throw new Error(value?.error?.message ?? "İmzalı erişim anahtarı alınamadı.");
    setTokens((old) => ({ ...old, [versionId]: value.token }));
    return value.token as string;
  }

  async function action(body: Row, formatSuccess: (result: Row) => string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await post(url, body);
      const response = await fetch(url);
      if (!response.ok) throw new Error("Oyun durumu yenilenemedi.");
      setState(await response.json());
      setMessage(formatSuccess(result));
    } catch (e) {
      setError(e instanceof Error ? e.message : "İşlem tamamlanamadı.");
    } finally {
      setBusy(false);
    }
  }

  async function openPreview(versionId: string) {
    setError("");
    try {
      const token = await ensureToken(versionId);
      setPreview(`/api/game-content/${versionId}/p_${token}/index.html`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ön izleme açılamadı.");
    }
  }

  async function toggleDetail(versionId: string) {
    setError("");
    if (openDetails[versionId]) {
      setOpenDetails((old) => ({ ...old, [versionId]: false }));
      return;
    }
    try {
      await ensureToken(versionId);
      setOpenDetails((old) => ({ ...old, [versionId]: true }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sürüm detayı açılamadı.");
    }
  }

  return (
    <main id="icerik" tabIndex={-1} className={`${styles.page} management-panel`}>
      <p className={styles.eyebrow}>ORGANİZATÖR</p>
      <h1>Oyun teslimleri</h1>
      <p className={styles.muted}>
        {state.contest?.endsAt
          ? `Bitiş: ${new Date(state.contest.endsAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}${state.contest.ended ? " · sona erdi" : " · sürüyor"}`
          : "Yarışma bitiş zamanı belirlenmedi."}
      </p>
      {message && <p role="status" className={styles.notice}>{message}</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <button
        className={styles.button}
        type="button"
        disabled={busy || !state.contest?.ended}
        onClick={() =>
          action({ action: "pin-all" }, (result) => {
            const parts = [`${Number(result.pinned ?? 0)} takımın son geçerli sürümü sabitlendi.`];
            if (Number(result.skipped ?? 0) > 0) {
              parts.push(`Önceden sabitlenmiş ${result.skipped} takım atlandı.`);
            }
            if (Number(result.skippedPreviousGeneration ?? 0) > 0) {
              parts.push(`Önceki dağıtıma ait ${result.skippedPreviousGeneration} takım atlandı.`);
            }
            if (Number(result.skippedWithoutClean ?? 0) > 0) {
              parts.push(`Temiz sürümü olmayan ${result.skippedWithoutClean} takım atlandı.`);
            }
            return parts.join(" ");
          })
        }
      >
        Bütün takımların son sürümünü sabitle
      </button>
      <div className={styles.organizerList}>
        {state.teams.map((team: Row) => {
          const history = team.gameId ? versions(team.gameId) : [];
          const chosen = selected[team.gameId] ?? team.latestVersionId ?? "";
          const current = history.find((version: Row) => version.id === team.publishedVersionId);
          return (
            <section className={styles.organizerCard} key={team.teamId}>
              <div className={styles.organizerHeading}>
                <div>
                  <p className={styles.eyebrow}>
                    {team.teamName}
                    {!team.teamActive ? ` · Dağıtım ${team.teamGeneration}` : ""}
                  </p>
                  <h2>{team.gameId ? team.gameTitle : "Oyun taslağı yok"}</h2>
                </div>
                <div className={styles.actionsInline}>
                  {!team.teamActive && <span className={styles.prevBadge}>Önceki dağıtım</span>}
                  <span className={styles.statusBadge}>
                    {team.latestVersionId ? `Son sürüm v${team.latestVersionNumber}` : "Eksik teslim"}
                  </span>
                </div>
              </div>
              {team.latestVersionId && (
                <p className={styles.muted}>
                  Gönderim: {new Date(team.latestSubmittedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })} · Dosya: {team.fileCount} · Tarama: {formatGameScanStatus(team.scanStatus)}
                </p>
              )}
              {history.length > 0 && (
                <>
                  <ul className={styles.fileList}>
                    {history.map((version: Row) => {
                      const token = tokens[version.id];
                      const isExpanded = Boolean(openDetails[version.id] && token);
                      const snap = version.snapshot ?? {};
                      const coverUrl =
                        snap.coverFileId && token
                          ? `/api/game-content/${version.id}/p_${token}/media/${encodeURIComponent(snap.coverFileId)}`
                          : undefined;
                      const screenshotUrls =
                        token && Array.isArray(snap.screenshotFileIds)
                          ? snap.screenshotFileIds.map(
                              (fileId: string) =>
                                `/api/game-content/${version.id}/p_${token}/media/${encodeURIComponent(fileId)}`,
                            )
                          : [];
                      return (
                        <li key={version.id} className={styles.versionItem}>
                          <div className={styles.versionSummaryRow}>
                            <span>
                              v{version.versionNumber} · {new Date(version.submittedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })} · {formatGameScanStatus(version.scanStatus)}
                              {team.pinnedVersionId === version.id ? " · jüri sürümü" : ""}
                              {team.publishedVersionId === version.id ? " · yayımlandı" : ""}
                            </span>
                            <span className={styles.actionsInline}>
                              <button type="button" className={styles.secondary} onClick={() => toggleDetail(version.id)}>
                                {isExpanded ? "Detayı gizle" : "Sürüm detayı"}
                              </button>
                              {version.hasHtml5 && (
                                <button type="button" className={styles.secondary} onClick={() => openPreview(version.id)}>
                                  Oyunu ön izle
                                </button>
                              )}
                              {version.clean && (
                                <button
                                  type="button"
                                  className={styles.button}
                                  disabled={busy || !state.contest?.ended}
                                  onClick={() =>
                                    action(
                                      { action: "publish", gameId: team.gameId, versionId: version.id },
                                      () => "Oyun yayımlandı; takım üyelerine bildirim kuyruğa alındı.",
                                    )
                                  }
                                >
                                  Yayımla
                                </button>
                              )}
                            </span>
                          </div>
                          {isExpanded && (
                            <div className={styles.versionDetail}>
                              <GamePublicView
                                preview
                                headingLevel={3}
                                game={{
                                  ...snap,
                                  hasCover: Boolean(coverUrl),
                                  coverUrl,
                                  screenshotUrls,
                                  screenshotCount: screenshotUrls.length,
                                  hasHtml5: version.hasHtml5,
                                  hasDownload: version.hasDownload,
                                }}
                              />
                              <div className={styles.downloadBox}>
                                <h4>Sürüm dosyaları</h4>
                                {Array.isArray(version.files) && version.files.length > 0 ? (
                                  <ul className={styles.fileList}>
                                    {version.files.map((file: Row) => (
                                      <li key={file.id}>
                                        <span>
                                          {file.originalName} · {formatGameFileKind(file.kind)} · {(Number(file.byteSize) / 1024 / 1024).toFixed(1)} MB · tarama: {formatGameScanStatus(file.scanStatus)}
                                        </span>
                                        {file.scanStatus === "clean" && (file.kind === "html5_zip" || file.kind === "download_zip") ? (
                                          <a
                                            className={styles.secondary}
                                            href={`/api/game-content/${version.id}/p_${token}/download/${encodeURIComponent(file.id)}`}
                                          >
                                            İndir
                                          </a>
                                        ) : file.scanStatus === "clean" ? (
                                          <a
                                            className={styles.secondary}
                                            href={`/api/game-content/${version.id}/p_${token}/media/${encodeURIComponent(file.id)}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                          >
                                            Görseli aç
                                          </a>
                                        ) : (
                                          <span className={styles.muted}>İndirme kapalı</span>
                                        )}
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <p className={styles.muted}>Bu sürümde yüklü dosya yok.</p>
                                )}
                              </div>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  <div className={styles.pinRow}>
                    <label>
                      Jüri sürümü
                      <select
                        value={chosen}
                        onChange={(e) => setSelected((old) => ({ ...old, [team.gameId]: e.target.value }))}
                      >
                        {history.map((version: Row) => (
                          <option key={version.id} value={version.id}>
                            v{version.versionNumber}
                            {version.clean ? "" : " · tarama uygun değil"}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Değişiklik gerekçesi
                      <input
                        value={reasons[team.gameId] ?? ""}
                        onChange={(e) => setReasons((old) => ({ ...old, [team.gameId]: e.target.value }))}
                      />
                    </label>
                    <button
                      className={styles.secondary}
                      type="button"
                      disabled={busy || !state.contest?.ended}
                      onClick={() =>
                        action(
                          { action: "pin", teamId: team.teamId, versionId: chosen, reason: reasons[team.gameId] },
                          () => "Jüri sürümü değiştirildi ve geçmişe eklendi.",
                        )
                      }
                    >
                      Tek takım sürümünü sabitle
                    </button>
                  </div>
                </>
              )}
              {current && (
                <div className={styles.pinRow}>
                  <label>
                    Yayından kaldırma gerekçesi
                    <input
                      value={reasons[`unpublish-${team.gameId}`] ?? ""}
                      onChange={(e) =>
                        setReasons((old) => ({ ...old, [`unpublish-${team.gameId}`]: e.target.value }))
                      }
                    />
                  </label>
                  <button
                    className={styles.secondary}
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      action(
                        {
                          action: "unpublish",
                          gameId: team.gameId,
                          versionId: current.id,
                          reason: reasons[`unpublish-${team.gameId}`],
                        },
                        () => "Oyun yayından kaldırıldı; takım üyelerine bildirim kuyruğa alındı.",
                      )
                    }
                  >
                    Yayından kaldır
                  </button>
                </div>
              )}
            </section>
          );
        })}
      </div>
      {preview && (
        <section className={styles.section}>
          <h2>Oyun ön izlemesi</h2>
          <button className={styles.secondary} type="button" onClick={() => setPreview("")}>
            Ön izlemeyi kapat
          </button>
          <div className={styles.screen}>
            <iframe
              title="Organizatör oyun ön izlemesi"
              src={preview}
              sandbox="allow-scripts allow-pointer-lock"
              allow="fullscreen; gamepad"
              referrerPolicy="no-referrer"
            />
          </div>
        </section>
      )}
    </main>
  );
}
