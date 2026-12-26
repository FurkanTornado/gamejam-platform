"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import styles from "./team-jam.module.css";
import { AnyRow, countdown, formatMissingInputs, json, kindLabels, localInput, post, roleLabels, statusLabels } from "./team-jam-ui";
import { GameSubmissionPanel } from "./game-submission-panel";

export function TeamWorkspacePanel({
  slug,
  initial,
}: {
  slug: string;
  initial: AnyRow;
}) {
  const router = useRouter(),
    [workspace, setWorkspace] = useState(initial),
    [inputs, setInputs] = useState<AnyRow | null>(null),
    [jam, setJam] = useState<AnyRow | null>(null),
    [support, setSupport] = useState<AnyRow | null>(null),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [task, setTask] = useState({
      title: "",
      assigneeUserId: "",
      status: "todo",
    }),
    [devlog, setDevlog] = useState(""),
    [repo, setRepo] = useState(String(initial.repository?.url ?? "")),
    [ticket, setTicket] = useState(""),
    [profile, setProfile] = useState({
      name: initial.team?.name ?? "",
      description: initial.team?.description ?? "",
      emblemShape: initial.team?.emblemShape ?? "circle",
      emblemColor: initial.team?.emblemColor ?? "#635bff",
    }),
    [localValues, setLocalValues] = useState<Record<string, string[]>>({}),
    [clockNow, setClockNow] = useState(0);
  const readOnly = Boolean(initial.readOnly);
  const workspaceQuery = initial.readOnly
    ? `?teamId=${initial.team?.teamId}`
    : "";
  async function refresh() {
    const [teamData, inputData, jamData] = await Promise.all([
      json(`/api/events/${slug}/team${workspaceQuery}`),
      json(`/api/events/${slug}/inputs`),
      json(`/api/events/${slug}/jam`),
    ]);
    const supportData = teamData.team ? await json(`/api/events/${slug}/support`) : null;
    setWorkspace(teamData);
    setInputs(inputData);
    setJam(jamData);
    setSupport(supportData);
    setRepo(teamData.repository?.url ?? "");
  }
  useEffect(() => {
    refresh().catch((e) =>
      setError(e instanceof Error ? e.message : "Çalışma alanı yüklenemedi."),
    );
  }, [slug]);
  useEffect(() => {
    if (!jam?.settings?.serverNow) return;
    const offset = Date.parse(jam.settings.serverNow) - Date.now();
    setClockNow(Date.now() + offset);
    const interval = window.setInterval(
      () => setClockNow(Date.now() + offset),
      1000,
    );
    return () => window.clearInterval(interval);
  }, [jam?.settings?.serverNow]);
  useEffect(() => {
    if (!jam?.settings?.opensAt || jam.settings.themeVisible) return;
    const delay = Math.max(
      0,
      new Date(jam.settings.opensAt).getTime() -
        new Date(jam.settings.serverNow).getTime(),
    );
    const timer = window.setTimeout(
      () => {
        router.refresh();
        refresh().catch(() => {});
      },
      Math.min(delay, 2_000_000_000),
    );
    return () => window.clearTimeout(timer);
  }, [
    jam?.settings?.opensAt,
    jam?.settings?.serverNow,
    jam?.settings?.themeVisible,
    router,
  ]);
  useEffect(() => {
    if (inputs?.settings?.inputs) {
      setLocalValues((old) => {
        const next = { ...old };
        for (const prompt of inputs.settings.inputs as AnyRow[]) {
          const saved = inputs.own?.entries?.find((entry: AnyRow) => entry.kind === prompt.kind)?.values ?? [];
          next[prompt.kind] = Array.from({ length: prompt.count }, (_, i) => old[prompt.kind]?.[i] ?? saved[i] ?? "");
        }
        return next;
      });
    }
  }, [inputs]);
  async function act(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      setMessage(success);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "İstek tamamlanamadı.");
    } finally {
      setBusy(false);
    }
  }
  async function sendInputs() {
    await act(
      () => json(`/api/events/${slug}/inputs`, post({
        values: inputPrompts.map((prompt: AnyRow) => ({ kind: prompt.kind, values: localValues[prompt.kind] ?? [] })),
      })),
      "Yaratıcı girdiler kaydedildi.",
    );
  }
  const inputPrompts = inputs?.settings?.inputs ?? [];
  const preservedEntries = (inputs?.own?.entries ?? []).flatMap((entry: AnyRow) => {
    const prompt = inputPrompts.find((item: AnyRow) => item.kind === entry.kind),
      values = prompt ? entry.values.slice(prompt.count) : entry.values;
    return values.length ? [{ kind: entry.kind, values }] : [];
  });
  const jamNow =
    clockNow || Date.parse(jam?.settings?.serverNow ?? "") || Date.now();
  const contestStatus = !jam?.settings?.themeVisible
    ? jam?.settings?.opensAt
      ? `Tema açılmasına: ${countdown(jam.settings.opensAt, jamNow)}`
      : "Tema açılma zamanı belirlenmedi"
    : !jam.settings.startsAt
      ? "Yarışma başlangıç zamanı belirlenmedi"
      : Date.parse(jam.settings.startsAt) > jamNow
        ? `Yarışma başlangıcına: ${countdown(jam.settings.startsAt, jamNow)}`
        : !jam.settings.endsAt
          ? "Yarışma sürüyor · bitiş zamanı belirlenmedi"
          : Date.parse(jam.settings.endsAt) > jamNow
            ? `Yarışma bitişine: ${countdown(jam.settings.endsAt, jamNow)}`
            : "Yarışma sona erdi";
  return (
    <div className={styles.shell}>
      <header className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>TAKIM ALANI</p>
          <h1>{workspace.team?.name || (workspace.noTeam ? "Takımım" : "Takım çalışma alanı")}</h1>
          <p>{workspace.team?.description || (workspace.noTeam ? "Henüz takımınız oluşturulmadı. Yaratıcı girdinizi bu sayfadan gönderebilirsiniz." : `${workspace.members.length} etkin üye`)}</p>
        </div>
        {workspace.team && <span
          className={styles.emblem}
          data-shape={workspace.team.emblemShape}
          style={{ "--emblem-color": workspace.team.emblemColor } as React.CSSProperties}
          aria-label="Takım amblemi"
        />}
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
      {jam?.settings && (
        <section className={styles.panel}>
          <h2>Yarışma</h2>
          {jam.settings.themeVisible ? (
            <>
              <h3>{jam.settings.theme || "Tema"}</h3>
              <p>{jam.settings.description}</p>
            </>
          ) : (
            <p className={styles.muted}>
              Tema henüz açılmadı. Açılma zamanı:{" "}
              {jam.settings.opensAt
                ? new Date(jam.settings.opensAt).toLocaleString("tr-TR", {
                    timeZone: "Europe/Istanbul",
                  })
                : "henüz belirlenmedi"}
              .
            </p>
          )}
          <p className={styles.notice} role="timer" aria-live="off">{contestStatus}</p>
          {jam.settings.rules && (
            <>
              <h3>Kurallar</h3>
              <p className={styles.pre}>{jam.settings.rules}</p>
            </>
          )}
          <p>
            Başlangıç:{" "}
            {jam.settings.startsAt
              ? new Date(jam.settings.startsAt).toLocaleString("tr-TR", {
                  timeZone: "Europe/Istanbul",
                })
              : "belirlenmedi"}{" "}
            · Bitiş:{" "}
            {jam.settings.endsAt
              ? new Date(jam.settings.endsAt).toLocaleString("tr-TR", {
                  timeZone: "Europe/Istanbul",
                })
              : "belirlenmedi"}
          </p>
        </section>
      )}
      {workspace.team && <section className={styles.panel}>
        <h2>Takım profili</h2>
        {!readOnly && (
          <div className={styles.form}>
            <label>
              Takım adı
              <input
                maxLength={100}
                value={profile.name}
                onChange={(e) =>
                  setProfile({ ...profile, name: e.target.value })
                }
              />
            </label>
            <label>
              Kısa açıklama
              <input
                maxLength={500}
                value={profile.description}
                onChange={(e) =>
                  setProfile({ ...profile, description: e.target.value })
                }
              />
            </label>
            <label>
              Amblem biçimi
              <select
                value={profile.emblemShape}
                onChange={(e) =>
                  setProfile({ ...profile, emblemShape: e.target.value })
                }
              >
                {[
                  ["circle", "Daire"],
                  ["diamond", "Baklava"],
                  ["hexagon", "Altıgen"],
                  ["star", "Yıldız"],
                ].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label>
              Amblem rengi
              <input
                type="color"
                value={profile.emblemColor}
                onChange={(e) =>
                  setProfile({ ...profile, emblemColor: e.target.value })
                }
              />
            </label>
            <button
              className={styles.primary}
              disabled={busy}
              onClick={() =>
                act(
                  () =>
                    json(
                      `/api/events/${slug}/team`,
                      post({
                        action: "profile",
                        teamId: workspace.team.teamId,
                        ...profile,
                      }),
                    ),
                  "Takım profili kaydedildi.",
                )
              }
            >
              Profili kaydet
            </button>
          </div>
        )}
        <div className={styles.memberList}>
          {workspace.members.map((member: AnyRow) => (
            <span key={member.userId}>
              {member.name} <small>{roleLabels[member.roleType]}</small>
            </span>
          ))}
        </div>
      </section>}
      {inputs && (
        <section className={styles.panel}>
          <h2>Yaratıcı girdiler</h2>
          <p className={styles.muted}>
            Son tarih:{" "}
            {inputs.settings.deadline
              ? new Date(inputs.settings.deadline).toLocaleString("tr-TR", {
                  timeZone: "Europe/Istanbul",
                })
              : "belirlenmedi"}
          </p>
          {inputs.isParticipant && inputPrompts.flatMap((prompt: AnyRow) =>
            Array.from({ length: prompt.count }, (_, index) => (
              <label className={styles.inputLine} key={`${prompt.kind}-${index}`}>
                {kindLabels[prompt.kind]} {index + 1}
                <input
                  maxLength={500}
                  value={localValues[prompt.kind]?.[index] ?? ""}
                  onChange={(event) => setLocalValues((old) => ({
                    ...old,
                    [prompt.kind]: (old[prompt.kind] ?? []).map((value, i) => i === index ? event.target.value : value),
                  }))}
                />
              </label>
            )),
          )}
          {inputs.isParticipant && inputs.own?.missingInputs?.length > 0 && (
            <p className={styles.muted} role="status">
              Eksik yanıt: {formatMissingInputs(inputs.own.missingInputs)}
            </p>
          )}
          {preservedEntries.length > 0 && (
            <div className={styles.historyList}>
              <h3>Önceki yanıtlar · türüyle korundu</h3>
              {preservedEntries.map((entry: AnyRow) => (
                <p key={entry.kind}><strong>{kindLabels[entry.kind]}:</strong> {entry.values.join(" · ")}</p>
              ))}
            </div>
          )}
          {inputs.isParticipant && (
            <button
              className={styles.primary}
              disabled={busy}
              onClick={sendInputs}
            >
              Girdilerimi kaydet
            </button>
          )}
          {inputs.teamResponses?.map((response: AnyRow) => (
            <article className={styles.card} key={response.userId}>
              <h3>{response.name}</h3>
              {(response.entries ?? []).map((entry: AnyRow) => (
                <p key={entry.kind}><strong>{kindLabels[entry.kind]}:</strong> {entry.values.join(" · ")}</p>
              ))}
            </article>
          ))}
        </section>
      )}
      {workspace.team && <section className={styles.panel}>
        <h2>Görevler</h2>
        {readOnly && (
          <p className={styles.muted}>Organizatör görünümü · salt okunur</p>
        )}
        <div className={styles.cards}>
          {workspace.tasks.map((item: AnyRow) => (
            <article className={styles.card} key={item.id}>
              <h3>{item.title}</h3>
              <p>
                {statusLabels[item.status]}
                {item.assigneeName ? ` · ${item.assigneeName}` : ""}
              </p>
              {!readOnly && (
                <button
                  onClick={() =>
                    setTask({
                      title: item.title,
                      assigneeUserId: item.assigneeUserId ?? "",
                      status: item.status,
                    })
                  }
                >
                  Düzenlemek için forma al
                </button>
              )}
            </article>
          ))}
        </div>
        {!readOnly && (
          <div className={styles.form}>
            <label>
              Görev başlığı
              <input
                maxLength={200}
                value={task.title}
                onChange={(e) => setTask({ ...task, title: e.target.value })}
              />
            </label>
            <label>
              Sorumlu üye
              <select
                value={task.assigneeUserId}
                onChange={(e) =>
                  setTask({ ...task, assigneeUserId: e.target.value })
                }
              >
                <option value="">Atanmamış</option>
                {workspace.members.map((member: AnyRow) => (
                  <option key={member.userId} value={member.userId}>
                    {member.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Durum
              <select
                value={task.status}
                onChange={(e) => setTask({ ...task, status: e.target.value })}
              >
                {Object.entries(statusLabels).map(([value, label]) => (
                  <option value={value} key={value}>{String(label)}</option>
                ))}
              </select>
            </label>
            <button
              className={styles.primary}
              disabled={busy}
              onClick={() =>
                act(
                  () =>
                    json(
                      `/api/events/${slug}/team`,
                      post({ action: "task", ...task }),
                    ),
                  "Görev kaydedildi.",
                )
              }
            >
              Görevi kaydet
            </button>
          </div>
        )}
      </section>}
      {workspace.team && <section className={styles.panel}>
        <h2>Devlog</h2>
        <div className={styles.cards}>
          {workspace.devlogs.map((entry: AnyRow) => (
            <article className={styles.card} key={entry.id}>
              <p className={styles.pre}>{entry.body}</p>
              <small>
                {entry.authorName} ·{" "}
                {new Date(entry.createdAt).toLocaleString("tr-TR", {
                  timeZone: "Europe/Istanbul",
                })}
              </small>
            </article>
          ))}
        </div>
        {!readOnly && (
          <>
            <label className={styles.wide}>
              Yeni not
              <textarea
                rows={3}
                maxLength={5000}
                value={devlog}
                onChange={(e) => setDevlog(e.target.value)}
              />
            </label>
            <button
              disabled={busy}
              onClick={() =>
                act(
                  () =>
                    json(
                      `/api/events/${slug}/team`,
                      post({ action: "devlog", body: devlog }),
                    ),
                  "Devlog eklendi.",
                )
              }
            >
              Devlog yaz
            </button>
          </>
        )}
      </section>}
      {workspace.team && <section className={styles.panel}>
        <h2>GitHub deposu</h2>
        {workspace.repository?.url && (
          <p>
            <a href={workspace.repository.url} target="_blank" rel="noreferrer">
              {workspace.repository.url}
            </a>
          </p>
        )}
        {!readOnly && (
          <div className={styles.inline}>
            <label>
              Depo bağlantısı
              <input
                type="url"
                value={repo}
                placeholder="https://github.com/sahip/depo"
                onChange={(e) => setRepo(e.target.value)}
              />
            </label>
            <button
              disabled={busy}
              onClick={() =>
                act(
                  () =>
                    json(
                      `/api/events/${slug}/team`,
                      post({ action: "repository", url: repo }),
                    ),
                  "GitHub bağlantısı kaydedildi.",
                )
              }
            >
              Kaydet
            </button>
          </div>
        )}
        <p className={styles.muted}>
          Bağlantı doğrulanır; GitHub API çağrısı yapılmaz.
        </p>
      </section>}
      {workspace.team && <section className={styles.panel}>
        <h2>Destek</h2>
        <div className={styles.cards}>
          {(support?.tickets ?? []).map((item: AnyRow) => (
            <article className={styles.card} key={item.id}>
              <h3>{item.subject}</h3>
              <p>{item.status === "open" ? "Açık" : "Kapalı"}</p>
              {item.history.map((entry: AnyRow, index: number) => (
                <p key={index}>
                  {entry.action === "answered" ? "Yanıt" : entry.action}:{" "}
                  {entry.value}
                </p>
              ))}
            </article>
          ))}
        </div>
        {!support?.staff && (
          <div className={styles.inline}>
            <label>
              Destek konusu
              <input
                maxLength={200}
                value={ticket}
                onChange={(e) => setTicket(e.target.value)}
              />
            </label>
            <button
              disabled={busy}
              onClick={() =>
                act(
                  () =>
                    json(
                      `/api/events/${slug}/support`,
                      post({ action: "create", subject: ticket }),
                    ),
                  "Destek talebi açıldı.",
                )
              }
            >
              Talep aç
            </button>
          </div>
        )}
      </section>}
      {workspace.team && !readOnly && <GameSubmissionPanel slug={slug} />}
    </div>
  );
}
