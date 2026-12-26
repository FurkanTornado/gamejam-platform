"use client";

import { useState } from "react";
import styles from "./team-jam.module.css";
import { AnyRow, json, localInput, post } from "./team-jam-ui";

export function JamManagementPanel({
  slug,
  initial,
}: {
  slug: string;
  initial: AnyRow;
}) {
  const [settings, setSettings] = useState({
      ...initial.settings,
      opensAt: localInput(initial.settings?.opensAt),
      startsAt: localInput(initial.settings?.startsAt),
      endsAt: localInput(initial.settings?.endsAt),
    }),
    [extension, setExtension] = useState({ endsAt: "", reason: "" }),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [history, setHistory] = useState<AnyRow[]>(initial.history ?? []);
  const teams: AnyRow[] = initial.teams ?? [];
  async function save() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await json(`/api/organizer/events/${slug}/jam`, post(settings));
      setMessage("Yarışma ayarları kaydedildi.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "İstek tamamlanamadı.");
    } finally {
      setBusy(false);
    }
  }
  async function extend() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await json(
        `/api/organizer/events/${slug}/jam`,
        post({ action: "extend", ...extension }),
      );
      setMessage("Yarışma süresi uzatıldı.");
      setExtension({ ...extension, reason: "" });
      const refreshed = await json(`/api/organizer/events/${slug}/jam`);
      setHistory(refreshed.history ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "İstek tamamlanamadı.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={styles.shell}>
      <header className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>YARIŞMA YÖNETİMİ</p>
          <h1>Yarışma alanı</h1>
          <p>Tema zamanını, yarışma takvimini ve takım ilerlemesini yönetin.</p>
        </div>
      </header>
      {message && (
        <p className={styles.notice} role="status">
          {message}
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <section className={styles.panel}>
        <h2>Yarışma bilgileri</h2>
        <div className={styles.form}>
          <label>
            Tema
            <input
              maxLength={200}
              value={settings.theme ?? ""}
              onChange={(e) =>
                setSettings({ ...settings, theme: e.target.value })
              }
            />
          </label>
          <label>
            Tema açılma zamanı · Türkiye saati
            <input
              type="datetime-local"
              value={settings.opensAt ?? ""}
              onChange={(e) =>
                setSettings({ ...settings, opensAt: e.target.value })
              }
            />
          </label>
          <label className={styles.wide}>
            Açıklama
            <textarea
              rows={3}
              maxLength={5000}
              value={settings.description ?? ""}
              onChange={(e) =>
                setSettings({ ...settings, description: e.target.value })
              }
            />
          </label>
          <label className={styles.wide}>
            Kurallar
            <textarea
              rows={5}
              maxLength={10000}
              value={settings.rules ?? ""}
              onChange={(e) =>
                setSettings({ ...settings, rules: e.target.value })
              }
            />
          </label>
          <label>
            Başlangıç · Türkiye saati
            <input
              type="datetime-local"
              value={settings.startsAt ?? ""}
              onChange={(e) =>
                setSettings({ ...settings, startsAt: e.target.value })
              }
            />
          </label>
          <label>
            Bitiş · Türkiye saati
            <input
              type="datetime-local"
              value={settings.endsAt ?? ""}
              onChange={(e) =>
                setSettings({ ...settings, endsAt: e.target.value })
              }
            />
          </label>
        </div>
        <button className={styles.primary} disabled={busy} onClick={save}>
          Ayarları kaydet
        </button>
      </section>
      <section className={styles.panel}>
        <h2>Süre uzat</h2>
        <p className={styles.muted}>
          Yeni bitiş zamanı mevcut bitişten ileri olmalıdır. Gerekçe ve
          değişiklik geçmişte saklanır.
        </p>
        <div className={styles.inline}>
          <label>
            Yeni bitiş
            <input
              type="datetime-local"
              value={extension.endsAt}
              onChange={(e) =>
                setExtension({ ...extension, endsAt: e.target.value })
              }
            />
          </label>
          <label>
            Gerekçe
            <input
              maxLength={1000}
              value={extension.reason}
              onChange={(e) =>
                setExtension({ ...extension, reason: e.target.value })
              }
            />
          </label>
          <button disabled={busy} onClick={extend}>
            Süreyi uzat
          </button>
        </div>
      </section>
      <section className={styles.panel}>
        <h2>Takım izleme</h2>
        {teams.length === 0 ? (
          <p className={styles.muted}>
            Henüz etkin takım yok. Takım dağıtımını kesinleştirin.
          </p>
        ) : (
          <div className={styles.cards}>
            {teams.map((team) => (
              <article className={styles.card} key={team.teamId}>
                <h3>{team.name || `Takım ${team.teamId}`}</h3>
                <p>
                  {team.memberCount} üye · {team.todoCount} yapılacak ·{" "}
                  {team.doingCount} yapılıyor · {team.doneCount} bitti
                </p>
                {team.warning && (
                  <p className={styles.error} role="status">
                    {team.warning}
                  </p>
                )}
                <p>
                  Son Devlog:{" "}
                  {team.lastDevlogAt
                    ? new Date(team.lastDevlogAt).toLocaleString("tr-TR", {
                        timeZone: "Europe/Istanbul",
                      })
                    : "Henüz yok"}
                </p>
                <p>
                  GitHub: {team.githubUrl || "Bağlantı eklenmedi"} · Açık
                  destek: {team.openSupportCount}
                </p>
              </article>
            ))}
          </div>
        )}
        <p className={styles.muted}>Oyun teslimi henüz açılmadı.</p>
      </section>
      <section className={styles.panel}>
        <h2>Süre uzatma geçmişi</h2>
        {history.length === 0 ? <p className={styles.muted}>Henüz süre uzatılmadı.</p> : history.map((item) => (
          <article className={styles.card} key={item.id}>
            <p>{item.actorName} · {new Date(item.changedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}</p>
            <p>{item.previousEnd ? new Date(item.previousEnd).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" }) : "Bitiş belirlenmemiş"} → {new Date(item.nextEnd).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}</p>
            <p>Gerekçe: {item.reason}</p>
          </article>
        ))}
      </section>
    </div>
  );
}
