import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { RiskLevel } from "../types/disaster.js";

export const PRIMARY_MODEL = "gemini-3.1-flash-lite";
export const FALLBACK_MODELS = ["gemini-2.5-flash", "gemini-4-hydrogen"] as const;
export const MODEL_CHAIN = [PRIMARY_MODEL, ...FALLBACK_MODELS] as const;
export const PER_CALL_TIMEOUT_MS = 25000;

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

export function getErrorStatus(err: unknown): number | undefined {
  const anyErr = err as any;
  const rawStatus = anyErr?.status ?? anyErr?.code ?? anyErr?.error?.code;
  if (typeof rawStatus === "number") return rawStatus;
  const msg = String(anyErr?.message || err || "");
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
  const msg = String((err as any)?.message || err || "").toLowerCase();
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
  baseConfig: Record<string, unknown>
): Record<string, unknown> {
  const config = { ...baseConfig };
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

export async function generateWithResilience(
  ai: { models: { generateContent: (req: any) => Promise<any> } },
  agentLabel: string,
  params: {
    contents: any;
    config: Record<string, unknown>;
  },
  options: ResilienceOptions = {}
) {
  const sessionModels = options.sessionModels ?? [...MODEL_CHAIN];
  const baseBackoffMs = options.baseBackoffMs ?? 1000;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const timeoutMs = options.timeoutMs ?? PER_CALL_TIMEOUT_MS;

  let lastError: unknown;

  for (let modelIdx = 0; modelIdx < sessionModels.length; modelIdx++) {
    const model = sessionModels[modelIdx];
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
          sessionModels.splice(modelIdx, 1);
          sessionModels.unshift(model);
        }
        return { response, model };
      } catch (err) {
        lastError = err;
        const status = getErrorStatus(err);
        const msg = String((err as any)?.message || err);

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

        if (modelIdx + 1 < sessionModels.length && isFallbackTriggerError(err)) {
          console.warn(
            `[${agentLabel}] ${model} exhausted (${status ?? "error"}). Switching to fallback model ${sessionModels[modelIdx + 1]}...`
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
  const msg = String((err as any)?.message || err || "Unknown server error");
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
  const imageBase64 = typeof raw.imageBase64 === "string" ? raw.imageBase64 : "";
  const mimeType = typeof raw.mimeType === "string" ? raw.mimeType : "";

  if (!imageBase64 || !mimeType) {
    throw new Error("Missing disaster image payload or MIME type.");
  }

  if (mimeType !== "image/jpeg" && mimeType !== "image/png") {
    throw new Error("Only JPG and PNG disaster imagery are supported.");
  }

  const cleanBase64 = imageBase64.includes(",")
    ? imageBase64.split(",")[1]
    : imageBase64;

  if (!cleanBase64 || cleanBase64.length > 24 * 1024 * 1024) {
    throw new Error("Disaster image payload is empty or exceeds maximum size.");
  }

  const rawFileName = typeof raw.fileName === "string" ? raw.fileName.trim() : "";
  const fileName = rawFileName.slice(0, 120).replace(/[<>]/g, "");

  const rawHint = typeof raw.sectorHint === "string" ? raw.sectorHint.trim() : "";
  const sectorHint = rawHint.slice(0, 240);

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
