"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import styles from "./team-jam.module.css";
import { AnyRow, json, kindLabels, localInput, post, roleLabels, statusLabels } from "./team-jam-ui";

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
    [profiles, setProfiles] = useState<Record<string, AnyRow>>({}),
    [distributionReason, setDistributionReason] = useState("");
  const participants: AnyRow[] = data.participants ?? [],
    teams: AnyRow[] = data.teams ?? [];
  const categories: string[] = data.categories ?? [...new Set(participants.map((p) => p.category).filter(Boolean))] as string[];
  const unmatchedCategories = categories.filter((item) => !settings.roleCategories?.[item]);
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
      const refreshed = await json(`/api/organizer/events/${slug}/inputs`);
      setData((old: AnyRow) => ({
        ...old,
        responses: refreshed.responses,
        missing: refreshed.missing,
      }));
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
        post({ previewId: preview.previewId, reason: distributionReason }),
      );
      setDistributionReason("");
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
              {item} {settings.roleCategories?.[item] ? "" : "· eşleşmedi"}
              <select
                value={settings.roleCategories?.[item] ?? ""}
                onChange={(e) => {
                  const roleCategories = { ...settings.roleCategories };
                  if (e.target.value) roleCategories[item] = e.target.value;
                  else delete roleCategories[item];
                  setSettings({ ...settings, roleCategories });
                }}
              >
                <option value="">Rol seçin</option>
                {Object.entries(roleLabels).map(([value, label]) => (
                  <option value={value} key={value}>
                    {String(label)}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        {unmatchedCategories.length > 0 && (
          <p className={styles.error} role="status">
            Eşleşmeyen kategori: {unmatchedCategories.join(", ")}
          </p>
        )}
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
                        {String(label)}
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
            {teams.length > 0 && (
              <label className={styles.reasonField}>
                Yeniden dağıtım gerekçesi
                <input
                  maxLength={1000}
                  value={distributionReason}
                  onChange={(event) => setDistributionReason(event.target.value)}
                />
              </label>
            )}
            <button
              className={styles.primary}
              disabled={busy || (teams.length > 0 && !distributionReason.trim())}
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
                        {[
                          ["circle", "Daire"],
                          ["diamond", "Baklava"],
                          ["hexagon", "Altıgen"],
                          ["star", "Yıldız"],
                        ].map(([shape, label]) => (
                          <option value={shape} key={shape}>{label}</option>
                        ))}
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
                      {String(label)}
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
              {(response.entries ?? []).length ? response.entries.map((entry: AnyRow) => (
                <p key={entry.kind}>
                  <strong>{kindLabels[entry.kind]}:</strong> {entry.values.join(" · ") || "Yanıt yok"}
                </p>
              )) : <p>Yanıt yok</p>}
              {response.missingInputs?.length > 0 && (
                <p className={styles.error}>
                  Eksik: {response.missingInputs.map((item: AnyRow) => `${kindLabels[item.kind]} (${item.count})`).join(", ")}
                </p>
              )}
            </article>
          ))}
        </div>
        {data.missing?.length > 0 && (
          <p className={styles.muted}>
            Eksik girdi verenler: {data.missing.map((person: AnyRow) =>
              `${person.name} (${person.missingInputs.map((item: AnyRow) => `${kindLabels[item.kind]} ${item.count}`).join(", ")})`,
            ).join(" · ")}
          </p>
        )}
      </section>
      {(data.distributions?.length > 0 || data.changes?.length > 0 || data.endedMemberships?.length > 0) && (
        <section className={styles.panel}>
          <h2>Takım geçmişi</h2>
          {data.distributions?.length > 0 && (
            <div className={styles.historyList}>
              <h3>Dağıtımlar</h3>
              {(Array.from(new Map(data.distributions.map((item: AnyRow) => [item.generation, item])).values()) as AnyRow[]).map((first: AnyRow) => {
                const group = data.distributions.filter((item: AnyRow) => item.generation === first.generation);
                return (
                  <article className={styles.card} key={first.generation}>
                    <h3>Dağıtım {first.generation}</h3>
                    <p>{new Date(first.createdAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })} · {first.actorName}</p>
                    {first.reason && <p>Gerekçe: {first.reason}</p>}
                    {group.map((team: AnyRow) => <p key={team.teamId}>{team.name}: {(team.members ?? []).map((member: AnyRow) => member.name).join(", ")}</p>)}
                  </article>
                );
              })}
            </div>
          )}
          {data.changes?.length > 0 && (
            <div className={styles.historyList}>
              <h3>Takım değişiklikleri</h3>
              {data.changes.map((item: AnyRow) => (
                <article className={styles.card} key={item.id}>
                  <p><strong>{item.userName}</strong> · {item.actorName} · {new Date(item.changedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" })}</p>
                  <p>{item.fromTeamName ?? "Takım dışında"} → {item.toTeamName ?? "Takım dışında"}</p>
                  <p>Gerekçe: {item.reason}</p>
                </article>
              ))}
            </div>
          )}
          {data.endedMemberships?.length > 0 && (
            <div className={styles.historyList}>
              <h3>Biten üyelikler</h3>
              {data.endedMemberships.map((item: AnyRow) => (
                <article className={styles.card} key={item.id}>
                  <p><strong>{item.userName}</strong> · {item.teamName} · {item.actorName ?? "Sistem"} · {item.endedAt ? new Date(item.endedAt).toLocaleString("tr-TR", { timeZone: "Europe/Istanbul" }) : "zaman yok"}</p>
                  <p>Gerekçe: {item.reason || "Belirtilmedi"}</p>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
