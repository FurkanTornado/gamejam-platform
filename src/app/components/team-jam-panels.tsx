"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import styles from "./team-jam.module.css";

type AnyRow = Record<string, any>;
const roleLabels: Record<string, string> = {
  programmer: "Programcı",
  designer: "Tasarımcı",
  other: "Diğer",
};
const kindLabels: Record<string, string> = {
  concept: "Kavram",
  color: "Renk",
  sentence: "Cümle",
};
const statusLabels: Record<string, string> = {
  todo: "Yapılacak",
  doing: "Yapılıyor",
  done: "Bitti",
};
function localInput(value: string | null | undefined) {
  if (!value) return "";
  const d = new Date(value);
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(d)
    .replace(" ", "T");
}
function countdown(target: string | null | undefined, now: number) {
  if (!target) return "zaman belirlenmedi";
  const seconds = Math.max(0, Math.floor((Date.parse(target) - now) / 1000)),
    days = Math.floor(seconds / 86400),
    hours = Math.floor((seconds % 86400) / 3600),
    minutes = Math.floor((seconds % 3600) / 60),
    remaining = seconds % 60;
  return [
    days ? `${days} gün` : null,
    `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`,
  ]
    .filter(Boolean)
    .join(" ");
}
async function json(url: string, init?: RequestInit) {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(data?.error?.message ?? "İstek tamamlanamadı.");
  return data;
}
const post = (body: unknown) => ({
  method: "POST",
  body: JSON.stringify(body),
});

export function TeamManagementPanel({
  slug,
  initial,
}: {
  slug: string;
  initial: AnyRow;
}) {
  const [data, setData] = useState(initial),
    [settings, setSettings] = useState(initial.settings),
    [inputSettings, setInputSettings] = useState<AnyRow>({
      inputs: [
        { kind: "concept", count: 2 },
        { kind: "color", count: 2 },
        { kind: "sentence", count: 1 },
      ],
      deadline: null,
    }),
    [preview, setPreview] = useState<AnyRow | null>(null),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [move, setMove] = useState<AnyRow>({}),
    [profiles, setProfiles] = useState<Record<string, AnyRow>>({});
  const [category, setCategory] = useState(""),
    [categoryRole, setCategoryRole] = useState("other");
  const participants: AnyRow[] = data.participants ?? [],
    teams: AnyRow[] = data.teams ?? [];
  const categories = useMemo(
    () =>
      [
        ...new Set(participants.map((p) => p.category).filter(Boolean)),
      ] as string[],
    [participants],
  );
  async function reloadManagement() {
    const [teamsData, inputsData] = await Promise.all([
      json(`/api/organizer/events/${slug}/teams`),
      json(`/api/organizer/events/${slug}/inputs`),
    ]);
    return {
      ...teamsData,
      responses: inputsData.responses,
      missing: inputsData.missing,
    };
  }
  useEffect(() => {
    let live = true;
    json(`/api/organizer/events/${slug}/inputs`)
      .then((value) => {
        if (live) {
          setInputSettings(value.settings);
          setData((old: AnyRow) => ({
            ...old,
            responses: value.responses,
            missing: value.missing,
          }));
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [slug]);
  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      setMessage(success);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "İstek tamamlanamadı.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function saveSettings() {
    await run(async () => {
      const result = await json(
        `/api/organizer/events/${slug}/teams`,
        post(settings),
      );
      setSettings(result.settings);
      setData({ ...data, settings: result.settings });
      setPreview(null);
    }, "Takım kuralları kaydedildi.");
  }
  async function saveInputSettings() {
    await run(async () => {
      const result = await json(
        `/api/organizer/events/${slug}/inputs`,
        post(inputSettings),
      );
      setInputSettings(result.settings);
    }, "Yaratıcı girdi ayarları kaydedildi.");
  }
  async function assignRole(userId: string, roleType: string) {
    await run(async () => {
      await json(
        `/api/organizer/events/${slug}/teams`,
        post({ action: "role", userId, roleType }),
      );
      setData(await reloadManagement());
      setPreview(null);
    }, "Katılımcı rolü güncellendi.");
  }
  async function generate() {
    await run(
      async () =>
        setPreview(
          await json(`/api/organizer/events/${slug}/teams/preview`, post({})),
        ),
      preview ? "Yeni ön izleme oluşturuldu." : "Ön izleme oluşturuldu.",
    );
  }
  async function finalize() {
    if (!preview) return;
    await run(async () => {
      await json(
        `/api/organizer/events/${slug}/teams/finalize`,
        post({ previewId: preview.previewId }),
      );
      setPreview(null);
      setData(await reloadManagement());
    }, "Takımlar kesinleştirildi.");
  }
  async function changeMember(userId: string, targetTeamId: string | null) {
    const reason = String(move[`${userId}:reason`] ?? "").trim();
    if (!reason) {
      setError("Takım değişikliği için gerekçe yazın.");
      return;
    }
    await run(async () => {
      await json(
        `/api/organizer/events/${slug}/teams/members`,
        post({ userId, targetTeamId, reason }),
      );
      setData(await reloadManagement());
      setMove({});
    }, "Takım üyeliği güncellendi.");
  }
  async function saveProfile(team: AnyRow) {
    const profile = profiles[team.teamId] ?? {
      name: team.name,
      description: team.description,
      emblemShape: team.emblemShape,
      emblemColor: team.emblemColor,
    };
    await run(async () => {
      await json(
        `/api/events/${slug}/team`,
        post({ action: "profile", teamId: team.teamId, ...profile }),
      );
      setData(await reloadManagement());
    }, "Takım profili kaydedildi.");
  }
  function changeInput(index: number, key: "kind" | "count", value: string) {
    setInputSettings((old: AnyRow) => ({
      ...old,
      inputs: old.inputs.map((input: AnyRow, i: number) =>
        i === index
          ? { ...input, [key]: key === "count" ? Number(value) : value }
          : input,
      ),
    }));
  }
  const assignedIds = new Set(
    teams.flatMap((team) =>
      (team.members ?? []).map((member: AnyRow) => member.userId),
    ),
  );
  const unassigned = participants.filter(
    (person) => !assignedIds.has(person.userId),
  );
  return (
    <div className={styles.shell}>
      <header className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>TAKIMLAR VE YARATICI GİRDİLER</p>
          <h1>Takım çalışma alanı</h1>
          <p>
            Katılımcı rollerini ve dağıtım kurallarını düzenleyin; ön izlemeyi
            gözden geçirip kesinleştirin.
          </p>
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
      <section className={styles.panel} aria-labelledby="team-rules">
        <h2 id="team-rules">Takım kuralları</h2>
        <div className={styles.grid}>
          {[
            ["teamCount", "Takım sayısı"],
            ["minMembers", "Takım başına en az üye"],
            ["maxMembers", "Takım başına en çok üye"],
            ["minProgrammers", "Takım başına en az programcı"],
            ["minDesigners", "Takım başına en az tasarımcı"],
          ].map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                min="0"
                max="100"
                value={settings[key]}
                onChange={(e) =>
                  setSettings({ ...settings, [key]: Number(e.target.value) })
                }
              />
            </label>
          ))}
        </div>
        <h3>Kategori eşleştirmesi</h3>
        <p className={styles.muted}>
          Başvuru kategorileri serbest metindir. Her kategoriyi açıkça
          eşleştirin.
        </p>
        <div className={styles.grid}>
          {categories.map((item) => (
            <label key={item}>
              {item}
              <select
                value={settings.roleCategories?.[item] ?? ""}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    roleCategories: {
                      ...settings.roleCategories,
                      [item]: e.target.value,
                    },
                  })
                }
              >
                <option value="">Rol seçin</option>
                {Object.entries(roleLabels).map(([value, label]) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <div className={styles.inline}>
          <label>
            Başvuru kategorisi
            <input
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              maxLength={120}
            />
          </label>
          <label>
            Rol
            <select
              value={categoryRole}
              onChange={(e) => setCategoryRole(e.target.value)}
            >
              {Object.entries(roleLabels).map(([value, label]) => (
                <option value={value} key={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => {
              if (category.trim())
                setSettings({
                  ...settings,
                  roleCategories: {
                    ...settings.roleCategories,
                    [category.trim()]: categoryRole,
                  },
                });
              setCategory("");
            }}
          >
            Eşleştirmeyi ekle
          </button>
        </div>
        <div className={styles.actions}>
          <button
            className={styles.primary}
            disabled={busy}
            onClick={saveSettings}
          >
            Kuralları kaydet
          </button>
          <button disabled={busy} onClick={generate}>
            {preview
              ? "Ön izlemeyi yeniden oluştur"
              : "Takım ön izlemesi oluştur"}
          </button>
        </div>
      </section>
      <section className={styles.panel}>
        <h2>Katılımcı rolleri</h2>
        <div className={styles.list}>
          {participants.map((person) => (
            <article className={styles.row} key={person.userId}>
              <div>
                <strong>{person.name}</strong>
                <p>
                  {person.category
                    ? `Başvuru: ${person.category}`
                    : "Başvurusu yok"}{" "}
                  ·{" "}
                  {person.roleType
                    ? roleLabels[person.roleType]
                    : "Rol belirsiz"}
                </p>
              </div>
              {!person.category && (
                <label className={styles.compact}>
                  Rol
                  <select
                    value={person.roleType ?? ""}
                    onChange={(e) => assignRole(person.userId, e.target.value)}
                  >
                    <option value="">Rol seçin</option>
                    {Object.entries(roleLabels).map(([value, label]) => (
                      <option value={value} key={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </article>
          ))}
        </div>
      </section>
      {preview && (
        <section className={`${styles.panel} ${styles.highlight}`}>
          <h2>Ön izleme</h2>
          <p className={styles.muted}>
            Bu görünümü yalnızca organizatörler görür. Kesinleştirme aynı
            dağılımı kaydeder.
          </p>
          <div className={styles.cards}>
            {preview.assignments.map((team: AnyRow) => (
              <article className={styles.card} key={team.teamIndex}>
                <h3>
                  Takım {team.teamIndex + 1} · {team.members.length} üye
                </h3>
                {team.members.map((member: AnyRow) => (
                  <p key={member.userId}>
                    {member.name}{" "}
                    <span className={styles.badge}>
                      {roleLabels[member.roleType]}
                    </span>
                  </p>
                ))}
              </article>
            ))}
          </div>
          <div className={styles.actions}>
            <button
              className={styles.primary}
              disabled={busy}
              onClick={finalize}
            >
              Bu ön izlemeyi kesinleştir
            </button>
            <button disabled={busy} onClick={generate}>
              Yeniden oluştur
            </button>
          </div>
        </section>
      )}
      {teams.length > 0 && (
        <section className={styles.panel}>
          <h2>Etkin takımlar</h2>
          <div className={styles.cards}>
            {teams.map((team: AnyRow) => {
              const profile = profiles[team.teamId] ?? {
                name: team.name ?? "",
                description: team.description ?? "",
                emblemShape: team.emblemShape ?? "circle",
                emblemColor: team.emblemColor ?? "#635bff",
              };
              return (
                <article className={styles.card} key={team.teamId}>
                  <h3>{team.name || `Takım ${team.teamId}`}</h3>
                  <p>{team.memberCount} etkin üye</p>
                  <Link
                    className="back-link"
                    href={`/events/${slug}/team?teamId=${team.teamId}`}
                  >
                    Çalışma alanını aç
                  </Link>
                  {team.warning && (
                    <p className={styles.error} role="status">
                      {team.warning}
                    </p>
                  )}
                  <div className={styles.form}>
                    <label>
                      Takım adı
                      <input
                        maxLength={100}
                        value={profile.name}
                        onChange={(e) =>
                          setProfiles({
                            ...profiles,
                            [team.teamId]: { ...profile, name: e.target.value },
                          })
                        }
                      />
                    </label>
                    <label>
                      Kısa açıklama
                      <input
                        maxLength={500}
                        value={profile.description}
                        onChange={(e) =>
                          setProfiles({
                            ...profiles,
                            [team.teamId]: {
                              ...profile,
                              description: e.target.value,
                            },
                          })
                        }
                      />
                    </label>
                    <label>
                      Amblem biçimi
                      <select
                        value={profile.emblemShape}
                        onChange={(e) =>
                          setProfiles({
                            ...profiles,
                            [team.teamId]: {
                              ...profile,
                              emblemShape: e.target.value,
                            },
                          })
                        }
                      >
                        {["circle", "diamond", "hexagon", "star"].map(
                          (shape) => (
                            <option value={shape} key={shape}>
                              {shape}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                    <label>
                      Amblem rengi
                      <input
                        type="color"
                        value={profile.emblemColor}
                        onChange={(e) =>
                          setProfiles({
                            ...profiles,
                            [team.teamId]: {
                              ...profile,
                              emblemColor: e.target.value,
                            },
                          })
                        }
                      />
                    </label>
                    <button disabled={busy} onClick={() => saveProfile(team)}>
                      Profili kaydet
                    </button>
                  </div>
                  {team.members.map((member: AnyRow) => (
                    <div className={styles.moveRow} key={member.userId}>
                      <span>
                        {member.name} · {roleLabels[member.roleType]}
                      </span>
                      <select
                        aria-label={`${member.name} için takım`}
                        value={move[`${member.userId}:team`] ?? team.teamId}
                        onChange={(e) =>
                          setMove({
                            ...move,
                            [`${member.userId}:team`]: e.target.value,
                          })
                        }
                      >
                        <option value={team.teamId}>Bu takım</option>
                        {teams
                          .filter((item: AnyRow) => item.teamId !== team.teamId)
                          .map((item: AnyRow) => (
                            <option key={item.teamId} value={item.teamId}>
                              {item.name || `Takım ${item.teamId}`}
                            </option>
                          ))}
                        <option value="remove">Takımdan çıkar</option>
                      </select>
                      <input
                        aria-label={`${member.name} değişiklik gerekçesi`}
                        placeholder="Gerekçe"
                        value={move[`${member.userId}:reason`] ?? ""}
                        onChange={(e) =>
                          setMove({
                            ...move,
                            [`${member.userId}:reason`]: e.target.value,
                          })
                        }
                      />
                      <button
                        onClick={() => {
                          const selected =
                            move[`${member.userId}:team`] ?? team.teamId;
                          changeMember(
                            member.userId,
                            selected === "remove" ? null : String(selected),
                          );
                        }}
                      >
                        Uygula
                      </button>
                    </div>
                  ))}
                </article>
              );
            })}
          </div>
          {unassigned.length > 0 && (
            <div className={styles.subpanel}>
              <h3>Takım bekleyen katılımcılar</h3>
              <p className={styles.muted}>Her ekleme için gerekçe yazın.</p>
              {unassigned.map((person: AnyRow) => (
                <div className={styles.moveRow} key={person.userId}>
                  <span>{person.name}</span>
                  <select
                    aria-label={`${person.name} için hedef takım`}
                    value={
                      move[`${person.userId}:team`] ?? teams[0]?.teamId ?? ""
                    }
                    onChange={(e) =>
                      setMove({
                        ...move,
                        [`${person.userId}:team`]: e.target.value,
                      })
                    }
                  >
                    {teams.map((team: AnyRow) => (
                      <option value={team.teamId} key={team.teamId}>
                        {team.name || `Takım ${team.teamId}`}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label={`${person.name} ekleme gerekçesi`}
                    placeholder="Gerekçe"
                    value={move[`${person.userId}:reason`] ?? ""}
                    onChange={(e) =>
                      setMove({
                        ...move,
                        [`${person.userId}:reason`]: e.target.value,
                      })
                    }
                  />
                  <button
                    disabled={!teams.length}
                    onClick={() =>
                      changeMember(
                        person.userId,
                        String(
                          move[`${person.userId}:team`] ??
                            teams[0]?.teamId ??
                            "",
                        ),
                      )
                    }
                  >
                    Takıma ekle
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      <section className={styles.panel}>
        <h2>Yaratıcı girdiler</h2>
        <p className={styles.muted}>
          Varsayılan: iki kavram, iki renk ve bir cümle. Ayar değişince daha
          önce gelen yanıtlar korunur.
        </p>
        <div className={styles.cards}>
          {inputSettings.inputs.map((item: AnyRow, index: number) => (
            <div className={styles.inline} key={`${item.kind}-${index}`}>
              <label>
                Girdi türü
                <select
                  value={item.kind}
                  onChange={(e) => changeInput(index, "kind", e.target.value)}
                >
                  {Object.entries(kindLabels).map(([value, label]) => (
                    <option value={value} key={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Sayı
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={item.count}
                  onChange={(e) => changeInput(index, "count", e.target.value)}
                />
              </label>
              <button
                onClick={() =>
                  setInputSettings({
                    ...inputSettings,
                    inputs: inputSettings.inputs.filter(
                      (_: AnyRow, i: number) => i !== index,
                    ),
                  })
                }
                disabled={inputSettings.inputs.length <= 1}
              >
                Türü kaldır
              </button>
            </div>
          ))}
        </div>
        {inputSettings.inputs.length < 3 && (
          <button
            onClick={() => {
              const next = (["concept", "color", "sentence"] as const).find(
                (kind) =>
                  !inputSettings.inputs.some(
                    (input: AnyRow) => input.kind === kind,
                  ),
              );
              if (next)
                setInputSettings({
                  ...inputSettings,
                  inputs: [...inputSettings.inputs, { kind: next, count: 1 }],
                });
            }}
          >
            Girdi türü ekle
          </button>
        )}
        <label className={styles.dateField}>
          Son tarih · Türkiye saati
          <input
            type="datetime-local"
            value={localInput(inputSettings.deadline)}
            onChange={(e) =>
              setInputSettings({
                ...inputSettings,
                deadline: e.target.value || null,
              })
            }
          />
        </label>
        <button
          className={styles.primary}
          disabled={busy}
          onClick={saveInputSettings}
        >
          Girdi ayarlarını kaydet
        </button>
        <div className={styles.cards}>
          {(data.responses ?? []).map((response: AnyRow) => (
            <article className={styles.card} key={response.userId}>
              <h3>{response.name}</h3>
              <p>
                {Array.isArray(response.values)
                  ? response.values.join(" · ")
                  : "Yanıt yok"}
              </p>
            </article>
          ))}
        </div>
        {data.missing?.length > 0 && (
          <p className={styles.muted}>
            Eksik girdi verenler:{" "}
            {data.missing.map((person: AnyRow) => person.name).join(", ")}
          </p>
        )}
      </section>
    </div>
  );
}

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
    [busy, setBusy] = useState(false);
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
    </div>
  );
}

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
      name: initial.team.name ?? "",
      description: initial.team.description ?? "",
      emblemShape: initial.team.emblemShape ?? "circle",
      emblemColor: initial.team.emblemColor ?? "#635bff",
    }),
    [localValues, setLocalValues] = useState<string[]>([]),
    [clockNow, setClockNow] = useState(0);
  const readOnly = Boolean(initial.readOnly);
  const workspaceQuery = initial.readOnly
    ? `?teamId=${initial.team.teamId}`
    : "";
  async function refresh() {
    const [teamData, inputData, jamData, supportData] = await Promise.all([
      json(`/api/events/${slug}/team${workspaceQuery}`),
      json(`/api/events/${slug}/inputs`),
      json(`/api/events/${slug}/jam`),
      json(`/api/events/${slug}/support`),
    ]);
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
      const count = inputs.settings.inputs.reduce(
        (sum: number, item: AnyRow) => sum + item.count,
        0,
      );
      setLocalValues((old) =>
        old.length === count
          ? old
          : Array.from(
              { length: count },
              (_, i) => inputs.own?.values?.[i] ?? "",
            ),
      );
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
      () => json(`/api/events/${slug}/inputs`, post({ values: localValues })),
      "Yaratıcı girdiler kaydedildi.",
    );
  }
  const inputPrompts = inputs?.settings?.inputs ?? [];
  const jamNow =
    clockNow || Date.parse(jam?.settings?.serverNow ?? "") || Date.now();
  const countdownTarget = jam?.settings?.themeVisible
    ? Date.parse(jam.settings.startsAt) > jamNow
      ? jam.settings.startsAt
      : jam.settings.endsAt
    : jam?.settings?.opensAt;
  const countdownLabel = jam?.settings?.themeVisible
    ? Date.parse(jam.settings.startsAt) > jamNow
      ? "Yarışma başlangıcına"
      : Date.parse(jam.settings.endsAt) > jamNow
        ? "Yarışma bitişine"
        : "Yarışma sona erdi"
    : "Tema açılmasına";
  return (
    <div className={styles.shell}>
      <header className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>TAKIM ALANI</p>
          <h1>{workspace.team.name || "Takım çalışma alanı"}</h1>
          <p>
            {workspace.team.description ||
              `${workspace.members.length} etkin üye`}
          </p>
        </div>
        <span
          className={styles.emblem}
          data-shape={workspace.team.emblemShape}
          style={
            {
              "--emblem-color": workspace.team.emblemColor,
            } as React.CSSProperties
          }
          aria-label="Takım amblemi"
        />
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
          <p className={styles.notice} role="timer" aria-live="off">
            {countdownLabel}: {countdown(countdownTarget, jamNow)}
          </p>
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
      <section className={styles.panel}>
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
                {["circle", "diamond", "hexagon", "star"].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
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
      </section>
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
          {inputs.isParticipant &&
            inputPrompts.map((prompt: AnyRow, index: number) =>
              Array.from({ length: prompt.count }, (_, j) => {
                const position =
                  inputPrompts
                    .slice(0, index)
                    .reduce(
                      (sum: number, item: AnyRow) => sum + item.count,
                      0,
                    ) + j;
                return (
                  <label
                    className={styles.inputLine}
                    key={`${prompt.kind}-${j}`}
                  >
                    {kindLabels[prompt.kind]} {j + 1}
                    <input
                      maxLength={500}
                      value={localValues[position] ?? ""}
                      onChange={(e) =>
                        setLocalValues((old) =>
                          old.map((value, i) =>
                            i === position ? e.target.value : value,
                          ),
                        )
                      }
                    />
                  </label>
                );
              }),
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
              <p>{response.values.join(" · ")}</p>
            </article>
          ))}
        </section>
      )}
      <section className={styles.panel}>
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
                  <option value={value} key={value}>
                    {label}
                  </option>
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
      </section>
      <section className={styles.panel}>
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
      </section>
      <section className={styles.panel}>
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
      </section>
      <section className={styles.panel}>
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
      </section>
      <p className={styles.muted}>Oyun teslimi henüz açılmadı.</p>
    </div>
  );
}

export function SupportManagementPanel({
  slug,
  initial,
}: {
  slug: string;
  initial: AnyRow;
}) {
  const [data, setData] = useState(initial),
    [subject, setSubject] = useState(""),
    [assigned, setAssigned] = useState<Record<string, string>>({}),
    [answers, setAnswers] = useState<Record<string, string>>({}),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function refresh() {
    setData(await json(`/api/events/${slug}/support`));
  }
  async function act(body: AnyRow, success: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await json(`/api/events/${slug}/support`, post(body));
      setMessage(success);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "İstek tamamlanamadı.");
    } finally {
      setBusy(false);
    }
  }
  const tickets: AnyRow[] = data.tickets ?? [];
  return (
    <section className={styles.shell}>
      <header className={styles.heading}>
        <div>
          <p className={styles.eyebrow}>ETKİNLİK DESTEĞİ</p>
          <h1>Destek talepleri</h1>
          <p>Takımların taleplerini ve yanıt geçmişini görüntüleyin.</p>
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
      {!data.staff && (
        <div className={styles.panel}>
          <h2>Yeni destek talebi</h2>
          <div className={styles.inline}>
            <label>
              Konu
              <input
                maxLength={200}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </label>
            <button
              className={styles.primary}
              disabled={busy}
              onClick={() =>
                act({ action: "create", subject }, "Destek talebi açıldı.")
              }
            >
              Talep aç
            </button>
          </div>
        </div>
      )}
      {tickets.length === 0 ? (
        <div className={styles.panel}>
          <p className={styles.muted}>Açık destek talebi yok.</p>
        </div>
      ) : (
        tickets.map((ticket) => (
          <article className={styles.panel} key={ticket.id}>
            <h2>{ticket.subject}</h2>
            <p className={styles.muted}>
              Takım {ticket.teamId} ·{" "}
              {ticket.status === "open" ? "Açık" : "Kapalı"} ·{" "}
              {new Date(ticket.createdAt).toLocaleString("tr-TR", {
                timeZone: "Europe/Istanbul",
              })}
            </p>
            <div className={styles.cards}>
              {ticket.history.map((entry: AnyRow, index: number) => (
                <p className={styles.card} key={index}>
                  <strong>
                    {entry.action === "answered"
                      ? "Yanıt"
                      : entry.action === "opened"
                        ? "Açıldı"
                        : entry.action === "assigned"
                          ? "Atama"
                          : "Durum"}
                    :
                  </strong>{" "}
                  {entry.value}
                </p>
              ))}
            </div>
            {data.staff && (
              <>
                <div className={styles.inline}>
                  <label>
                    Atanan görevli
                    <select
                      value={assigned[ticket.id] ?? ticket.assignedTo ?? ""}
                      onChange={(e) =>
                        setAssigned({
                          ...assigned,
                          [ticket.id]: e.target.value,
                        })
                      }
                    >
                      <option value="">Atama yok</option>
                      {(data.staffMembers ?? []).map((person: AnyRow) => (
                        <option value={person.userId} key={person.userId}>
                          {person.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    disabled={busy}
                    onClick={() =>
                      act(
                        {
                          action: "assign",
                          ticketId: ticket.id,
                          assignedTo:
                            assigned[ticket.id] ?? ticket.assignedTo ?? "",
                        },
                        "Talep ataması güncellendi.",
                      )
                    }
                  >
                    Ata
                  </button>
                </div>
                <label>
                  Yanıt
                  <textarea
                    rows={3}
                    maxLength={5000}
                    value={answers[ticket.id] ?? ""}
                    onChange={(e) =>
                      setAnswers({ ...answers, [ticket.id]: e.target.value })
                    }
                  />
                </label>
                <div className={styles.actions}>
                  <button
                    disabled={busy}
                    onClick={() =>
                      act(
                        {
                          action: "answer",
                          ticketId: ticket.id,
                          message: answers[ticket.id] ?? "",
                        },
                        "Yanıt kaydedildi.",
                      )
                    }
                  >
                    Yanıtla
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      act(
                        {
                          action: ticket.status === "open" ? "close" : "reopen",
                          ticketId: ticket.id,
                        },
                        ticket.status === "open"
                          ? "Talep kapatıldı."
                          : "Talep yeniden açıldı.",
                      )
                    }
                  >
                    {ticket.status === "open" ? "Talebi kapat" : "Yeniden aç"}
                  </button>
                </div>
              </>
            )}
          </article>
        ))
      )}
    </section>
  );
}
