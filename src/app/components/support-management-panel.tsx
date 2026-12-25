"use client";

import { useState } from "react";
import styles from "./team-jam.module.css";
import { AnyRow, json, post } from "./team-jam-ui";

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
