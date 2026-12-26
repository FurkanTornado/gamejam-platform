export type AnyRow = Record<string, any>;
export const roleLabels: Record<string, string> = {
  programmer: "Programcı",
  designer: "Tasarımcı",
  other: "Diğer",
};
export const kindLabels: Record<string, string> = {
  concept: "Kavram",
  color: "Renk",
  sentence: "Cümle",
};
export function formatMissingInputs(items: AnyRow[]) {
  return items
    .map((item) => {
      const label = (kindLabels[item.kind] ?? String(item.kind)).toLocaleLowerCase("tr-TR");
      return `${item.count} ${label}`;
    })
    .join(", ");
}
export const statusLabels: Record<string, string> = {
  todo: "Yapılacak",
  doing: "Yapılıyor",
  done: "Bitti",
};
export function localInput(value: string | null | undefined) {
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
export function countdown(target: string | null | undefined, now: number) {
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
export async function json(url: string, init?: RequestInit) {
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
export const post = (body: unknown) => ({
  method: "POST",
  body: JSON.stringify(body),
});
