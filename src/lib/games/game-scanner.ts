import { createReadStream } from "node:fs";
import type { GameFileKind } from "./game-files";
import { resolveSyntheticScanAdapter } from "@/lib/demo/synthetic-scan-policy.mjs";

export type GameScanResult = { verdict: "clean" | "rejected" | "error"; adapter: string; detail: string };
const REJECT = "SYNTHETIC-GAME-SCAN-REJECT";
const ERROR = "SYNTHETIC-GAME-SCAN-ERROR";

export function syntheticGameScannerIsActive(): boolean {
  return resolveSyntheticScanAdapter(process.env.GAME_SCANNER_ADAPTER) !== null;
}

export async function scanGameFile(filePath: string, _kind: GameFileKind): Promise<GameScanResult> {
  const adapter = resolveSyntheticScanAdapter(process.env.GAME_SCANNER_ADAPTER);
  if (!adapter) return {
    verdict: "error",
    adapter: "unconfigured_fail_closed",
    detail: "Onaylı gerçek oyun dosyası tarayıcısı etkin değil; oyun dosyası kapalı (fail-closed).",
  };
  let tail = Buffer.alloc(0);
  let foundReject = false;
  let foundError = false;
  for await (const chunk of createReadStream(filePath, { highWaterMark: 64 * 1024 })) {
    const bytes = Buffer.concat([tail, Buffer.from(chunk)]);
    if (bytes.includes(REJECT)) foundReject = true;
    if (bytes.includes(ERROR)) foundError = true;
    tail = bytes.subarray(Math.max(0, bytes.length - 40));
  }
  if (foundError) return { verdict: "error", adapter, detail: "Sentetik tarayıcı hata sonucu verdi; dosya kapalı kaldı." };
  if (foundReject) return { verdict: "rejected", adapter, detail: "Sentetik tarayıcı dosyayı reddetti." };
  return { verdict: "clean", adapter, detail: "Sentetik tarama temiz sonucu verdi; gerçek antivirüs değildir." };
}
