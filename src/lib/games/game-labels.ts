export const GAME_FILE_KIND_LABELS: Record<string, string> = {
  html5_zip: "HTML5 ZIP",
  download_zip: "İndirilebilir ZIP",
  cover: "Kapak görseli",
  screenshot: "Ekran görüntüsü",
};

export const GAME_SCAN_STATUS_LABELS: Record<string, string> = {
  pending: "taranıyor",
  clean: "temiz",
  rejected: "reddedildi",
  error: "hata / kapalı",
  none: "dosya yok",
};

export function formatGameFileKind(kind: unknown): string {
  return GAME_FILE_KIND_LABELS[String(kind ?? "")] ?? "Dosya";
}

export function formatGameScanStatus(status: unknown): string {
  return GAME_SCAN_STATUS_LABELS[String(status ?? "")] ?? "bilinmiyor";
}
