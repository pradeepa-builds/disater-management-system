import { createHash } from "crypto";
import {
  GoogleGenAI,
  ThinkingLevel,
  type ContentListUnion,
  type GenerateContentConfig,
  type GenerateContentParameters,
} from "@google/genai";
import type { RiskLevel } from "../types/disaster.js";

export const PRIMARY_MODEL = "gemini-3.1-flash-lite";
export const FALLBACK_MODELS = ["gemini-2.5-flash", "gemini-4-hydrogen"] as const;
export const MODEL_CHAIN = [PRIMARY_MODEL, ...FALLBACK_MODELS] as const;
export const PER_CALL_TIMEOUT_MS = 25000;
export const MAX_BASE64_LENGTH = 24 * 1024 * 1024;

export function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new Error(
      "GEMINI_API_KEY is not configured. Please set a valid Gemini API key in Settings > Secrets."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

export function toErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err ?? "Unknown server error");
}

export function getErrorStatus(err: unknown): number | undefined {
  if (err && typeof err === "object") {
    const rec = err as {
      status?: unknown;
      code?: unknown;
      error?: { code?: unknown };
    };
    const rawStatus = rec.status ?? rec.code ?? rec.error?.code;
    if (typeof rawStatus === "number") return rawStatus;
  }
  const msg = toErrorMessage(err);
  if (msg.includes("503") || msg.includes("UNAVAILABLE")) return 503;
  if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) return 429;
  if (msg.includes("404") || msg.includes("NOT_FOUND")) return 404;
  if (msg.includes("403") || msg.includes("PERMISSION_DENIED")) return 403;
  if (msg.includes("400") || msg.includes("API_KEY_INVALID")) return 400;
  if (msg.includes("500") || msg.includes("INTERNAL")) return 500;
  if (msg.includes("504") || msg.includes("DEADLINE_EXCEEDED")) return 504;
  return undefined;
}

export function isRetryableError(err: unknown): boolean {
  const status = getErrorStatus(err);
  const msg = toErrorMessage(err).toLowerCase();
  if (status === 400 || status === 401 || status === 403) return false;
  return (
    status === 503 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 504 ||
    msg.includes("unavailable") ||
    msg.includes("high demand") ||
    msg.includes("overloaded") ||
    msg.includes("resource_exhausted") ||
    msg.includes("rate limit") ||
    msg.includes("timed out") ||
    msg.includes("fetch failed") ||
    msg.includes("econnreset")
  );
}

export function isFallbackTriggerError(err: unknown): boolean {
  const status = getErrorStatus(err);
  return isRetryableError(err) || status === 404;
}

export function buildModelConfig(
  model: string,
  baseConfig: GenerateContentConfig
): GenerateContentConfig {
  const config: GenerateContentConfig = { ...baseConfig };
  if (model.startsWith("gemini-4")) {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
  } else if (model.startsWith("gemini-3")) {
    config.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
  } else {
    delete config.thinkingConfig;
  }
  return config;
}

export async function callWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(`504 DEADLINE_EXCEEDED: ${label} timed out after ${timeoutMs}ms`)
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface ResilienceOptions {
  sessionModels?: string[];
  baseBackoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

export interface GeminiLikeClient {
  models: {
    generateContent: (
      req: GenerateContentParameters
    ) => Promise<{ text?: string }>;
  };
}

function promoteHealthyModel(sessionModels: string[], healthyModel: string): void {
  const currentIdx = sessionModels.indexOf(healthyModel);
  if (currentIdx > 0) {
    sessionModels.splice(currentIdx, 1);
    sessionModels.unshift(healthyModel);
  }
}

export async function generateWithResilience(
  ai: GeminiLikeClient,
  agentLabel: string,
  params: {
    contents: ContentListUnion;
    config: GenerateContentConfig;
  },
  options: ResilienceOptions = {}
) {
  const sessionModels = options.sessionModels ?? [...MODEL_CHAIN];
  const baseBackoffMs = options.baseBackoffMs ?? 1000;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeoutMs = options.timeoutMs ?? PER_CALL_TIMEOUT_MS;

  let lastError: unknown;
  const orderedSnapshot = [...sessionModels];

  for (let modelIdx = 0; modelIdx < orderedSnapshot.length; modelIdx++) {
    const model = orderedSnapshot[modelIdx];
    const maxAttempts = modelIdx === 0 ? 3 : 2;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const modelConfig = buildModelConfig(model, params.config);
        const response = await callWithTimeout(
          ai.models.generateContent({
            model,
            contents: params.contents,
            config: modelConfig,
          }),
          timeoutMs,
          `${agentLabel} (${model})`
        );
        if (modelIdx > 0) {
          promoteHealthyModel(sessionModels, model);
        }
        return { response, model };
      } catch (err) {
        lastError = err;
        const status = getErrorStatus(err);
        const msg = toErrorMessage(err);

        if (status === 400 || status === 401 || status === 403) {
          throw err;
        }

        const canRetrySameModel =
          attempt + 1 < maxAttempts && isRetryableError(err);

        if (canRetrySameModel) {
          const baseDelay = baseBackoffMs * Math.pow(2, attempt);
          const jitter = baseBackoffMs > 0 ? Math.floor(Math.random() * 250) : 0;
          const delayMs = baseDelay + jitter;
          console.warn(
            `[${agentLabel}] ${model} failed (${status ?? "error"}: ${msg.slice(0, 120)}). Retrying in ${delayMs}ms (attempt ${attempt + 2}/${maxAttempts})...`
          );
          await sleep(delayMs);
          continue;
        }

        if (modelIdx + 1 < orderedSnapshot.length && isFallbackTriggerError(err)) {
          console.warn(
            `[${agentLabel}] ${model} exhausted (${status ?? "error"}). Switching to fallback model ${orderedSnapshot[modelIdx + 1]}...`
          );
          break;
        }

        throw err;
      }
    }
  }

  throw lastError;
}

export function parseJsonSafely<T>(raw: string | undefined, fallbackLabel: string): T {
  if (!raw) {
    throw new Error(`Empty response received from Gemini for ${fallbackLabel}.`);
  }
  const trimmed = raw.trim();
  const cleaned = trimmed
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "");
  return JSON.parse(cleaned) as T;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function normalizeRisk(value: string): RiskLevel {
  const v = (value || "").toLowerCase();
  if (v.includes("high") || v.includes("critical") || v.includes("severe")) return "High";
  if (v.includes("med") || v.includes("mod") || v.includes("elevated")) return "Medium";
  return "Low";
}

export function formatErrorForClient(err: unknown): string {
  const status = getErrorStatus(err);
  const msg = toErrorMessage(err);
  if (status === 400 || msg.includes("API_KEY_INVALID")) {
    return "Gemini API rejected the request or API key. Check your key in Settings > Secrets.";
  }
  if (status === 403 || msg.includes("PERMISSION_DENIED")) {
    return "Permission denied by Gemini API. Verify your API key in Settings > Secrets.";
  }
  if (status === 503 || msg.includes("UNAVAILABLE")) {
    return "Gemini AI service is temporarily unavailable (503 UNAVAILABLE) across primary and fallback models after automatic retries. Please retry in a few moments.";
  }
  if (status === 429 || msg.includes("RESOURCE_EXHAUSTED")) {
    return "Gemini API rate limit or quota exceeded (429) across all fallback models. Please wait briefly or check your quota in Settings > Secrets.";
  }
  if (status === 504 || msg.includes("DEADLINE_EXCEEDED")) {
    return "Gemini API timed out across primary and fallback models. Please retry your analysis.";
  }
  if (status === 404 || msg.includes("NOT_FOUND")) {
    return "None of the configured Gemini Flash models were found for your API key. Please check model availability in Google AI Studio.";
  }
  return `Gemini analysis failed: ${msg}`;
}

export function hasValidImageMagicBytes(
  cleanBase64: string,
  mimeType: "image/jpeg" | "image/png"
): boolean {
  try {
    const header = Buffer.from(cleanBase64.slice(0, 24), "base64");
    if (mimeType === "image/jpeg") {
      return header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    }
    return (
      header.length >= 8 &&
      header[0] === 0x89 &&
      header[1] === 0x50 &&
      header[2] === 0x4e &&
      header[3] === 0x47 &&
      header[4] === 0x0d &&
      header[5] === 0x0a &&
      header[6] === 0x1a &&
      header[7] === 0x0a
    );
  } catch {
    return false;
  }
}

export function sanitizeTextField(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001F\u007F<>]/g, "")
    .trim()
    .slice(0, maxLength);
}

export interface ValidatedAssessmentInput {
  cleanBase64: string;
  mimeType: "image/jpeg" | "image/png";
  fileName: string;
  sectorHint: string;
  safePreviewDataUrl: string;
  suppliedCoordinates?: { lat: number; lng: number };
}

export function validateAssessmentInput(body: unknown): ValidatedAssessmentInput {
  const raw = (body ?? {}) as Record<string, unknown>;
  const imageBase64 = typeof raw.imageBase64 === "string" ? raw.imageBase64.trim() : "";
  const mimeType = typeof raw.mimeType === "string" ? raw.mimeType : "";

  if (!imageBase64 || !mimeType) {
    throw new Error("Missing disaster image payload or MIME type.");
  }

  if (mimeType !== "image/jpeg" && mimeType !== "image/png") {
    throw new Error("Only JPG and PNG disaster imagery are supported.");
  }

  const cleanBase64 = (
    imageBase64.includes(",") ? imageBase64.split(",")[1] : imageBase64
  ).replace(/\s+/g, "");

  if (!cleanBase64 || cleanBase64.length > MAX_BASE64_LENGTH) {
    throw new Error("Disaster image payload is empty or exceeds maximum size.");
  }

  if (!/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
    throw new Error("Disaster image payload contains invalid base64 encoding.");
  }

  if (!hasValidImageMagicBytes(cleanBase64, mimeType)) {
    throw new Error(
      "Uploaded file contents do not match a valid JPG or PNG image signature."
    );
  }

  const fileName = sanitizeTextField(raw.fileName, 120);
  const sectorHint = sanitizeTextField(raw.sectorHint, 240);

  const rawPreview = typeof raw.previewDataUrl === "string" ? raw.previewDataUrl.trim() : "";
  const safePreviewDataUrl = /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(
    rawPreview
  )
    ? rawPreview
    : "";

  let suppliedCoordinates: { lat: number; lng: number } | undefined;
  if (raw.suppliedCoordinates && typeof raw.suppliedCoordinates === "object") {
    const coords = raw.suppliedCoordinates as Record<string, unknown>;
    if (
      typeof coords.lat === "number" &&
      typeof coords.lng === "number" &&
      Number.isFinite(coords.lat) &&
      Number.isFinite(coords.lng) &&
      coords.lat >= -90 &&
      coords.lat <= 90 &&
      coords.lng >= -180 &&
      coords.lng <= 180
    ) {
      suppliedCoordinates = { lat: coords.lat, lng: coords.lng };
    } else if (coords.lat !== undefined || coords.lng !== undefined) {
      throw new Error(
        "Invalid supplied coordinates. Latitude must be -90..90 and Longitude -180..180."
      );
    }
  }

  return {
    cleanBase64,
    mimeType,
    fileName,
    sectorHint,
    safePreviewDataUrl,
    suppliedCoordinates,
  };
}

export function buildAssessmentCacheKey(input: ValidatedAssessmentInput): string {
  return createHash("sha256")
    .update(input.mimeType)
    .update("\0")
    .update(input.cleanBase64)
    .update("\0")
    .update(input.sectorHint)
    .update("\0")
    .update(
      input.suppliedCoordinates
        ? `${input.suppliedCoordinates.lat.toFixed(5)},${input.suppliedCoordinates.lng.toFixed(5)}`
        : ""
    )
    .digest("hex");
}
