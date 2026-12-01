import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import type {
  AffectedLocation,
  AgentExecution,
  AgentId,
  DamageDomain,
  DisasterAssessment,
  EmergencyCentre,
  RescueRecommendation,
  RiskLevel,
} from "./src/types/disaster.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const PRIMARY_MODEL = "gemini-3.1-flash-lite";
const FALLBACK_MODELS = ["gemini-2.5-flash", "gemini-4-hydrogen"] as const;
const MODEL_CHAIN = [PRIMARY_MODEL, ...FALLBACK_MODELS] as const;
const PER_CALL_TIMEOUT_MS = 25000;

function getAiClient(): GoogleGenAI {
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

function getErrorStatus(err: unknown): number | undefined {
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

function isRetryableError(err: unknown): boolean {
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

function isFallbackTriggerError(err: unknown): boolean {
  const status = getErrorStatus(err);
  return isRetryableError(err) || status === 404;
}

function buildModelConfig(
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

async function callWithTimeout<T>(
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
          reject(new Error(`504 DEADLINE_EXCEEDED: ${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function generateWithResilience(
  ai: GoogleGenAI,
  agentLabel: string,
  params: {
    contents: any;
    config: Record<string, unknown>;
  },
  sessionModels: string[] = [...MODEL_CHAIN]
) {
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
          PER_CALL_TIMEOUT_MS,
          `${agentLabel} (${model})`
        );
        if (modelIdx > 0) {
          // Promote the healthy fallback model for remaining agents in this pipeline
          sessionModels.splice(modelIdx, 1);
          sessionModels.unshift(model);
        }
        return { response, model };
      } catch (err) {
        lastError = err;
        const status = getErrorStatus(err);
        const msg = String((err as any)?.message || err);

        // Fail fast on authentication / invalid API key errors
        if (status === 400 || status === 401 || status === 403) {
          throw err;
        }

        const canRetrySameModel =
          attempt + 1 < maxAttempts && isRetryableError(err);

        if (canRetrySameModel) {
          const baseDelay = 1000 * Math.pow(2, attempt); // 1s, 2s
          const jitter = Math.floor(Math.random() * 250);
          const delayMs = baseDelay + jitter;
          console.warn(
            `[${agentLabel}] ${model} failed (${status ?? "error"}: ${msg.slice(0, 120)}). Retrying in ${delayMs}ms (attempt ${attempt + 2}/${maxAttempts})...`
          );
          await new Promise((r) => setTimeout(r, delayMs));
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

function parseJsonSafely<T>(raw: string | undefined, fallbackLabel: string): T {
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

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function normalizeRisk(value: string): RiskLevel {
  const v = (value || "").toLowerCase();
  if (v.includes("high") || v.includes("critical") || v.includes("severe")) return "High";
  if (v.includes("med") || v.includes("mod") || v.includes("elevated")) return "Medium";
  return "Low";
}

function formatErrorForClient(err: unknown): string {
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

const app = express();
app.use(express.json({ limit: "25mb" }));

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    hasApiKey: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "MY_GEMINI_API_KEY"),
    primaryModel: PRIMARY_MODEL,
    fallbackModels: FALLBACK_MODELS,
  });
});

app.post("/api/assess-stream", async (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");

  const sendEvent = (event: string, payload: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
  };

  try {
    const {
      imageBase64,
      mimeType,
      fileName,
      sectorHint,
      previewDataUrl,
      suppliedCoordinates,
    } = req.body as {
      imageBase64?: string;
      mimeType?: string;
      fileName?: string;
      sectorHint?: string;
      previewDataUrl?: string;
      suppliedCoordinates?: { lat?: number; lng?: number };
    };

    const hasSuppliedCoords =
      suppliedCoordinates &&
      typeof suppliedCoordinates.lat === "number" &&
      typeof suppliedCoordinates.lng === "number" &&
      Number.isFinite(suppliedCoordinates.lat) &&
      Number.isFinite(suppliedCoordinates.lng) &&
      suppliedCoordinates.lat >= -90 &&
      suppliedCoordinates.lat <= 90 &&
      suppliedCoordinates.lng >= -180 &&
      suppliedCoordinates.lng <= 180;

    if (!imageBase64 || !mimeType) {
      sendEvent("error", { message: "Missing disaster image payload or MIME type." });
      res.end();
      return;
    }

    if (mimeType !== "image/jpeg" && mimeType !== "image/png") {
      sendEvent("error", { message: "Only JPG and PNG disaster imagery are supported." });
      res.end();
      return;
    }

    const cleanBase64 = imageBase64.includes(",")
      ? imageBase64.split(",")[1]
      : imageBase64;

    const ai = getAiClient();
    const imagePart = {
      inlineData: {
        mimeType,
        data: cleanBase64,
      },
    };

    const hintParts: string[] = [];
    if (sectorHint?.trim()) {
      hintParts.push(`Operator location/context note: "${sectorHint.trim()}".`);
    }
    if (hasSuppliedCoords) {
      hintParts.push(
        `Operator supplied exact GPS coordinates: lat ${suppliedCoordinates!.lat}, lng ${suppliedCoordinates!.lng}.`
      );
    }
    const hintText =
      hintParts.length > 0
        ? hintParts.join(" ")
        : "No operator location note provided; infer realistic sector naming from the visual terrain.";

    const emitAgentStart = (id: AgentId, order: number, name: string, role: string) => {
      sendEvent("agent_update", {
        id,
        order,
        name,
        role,
        status: "running",
        summary: "Executing analysis...",
        findings: [],
        confidence: 0,
      } satisfies AgentExecution);
    };

    const emitAgentDone = (agent: AgentExecution) => {
      sendEvent("agent_update", agent);
    };

    const sessionModels = [...MODEL_CHAIN];

    // ---------------------------------------------------------
    // AGENT 1: Image Analysis Agent (Multimodal)
    // ---------------------------------------------------------
    emitAgentStart(
      "image_analysis",
      1,
      "Image Analysis Agent",
      "Multimodal Visual Evidence Extraction"
    );
    const t1 = Date.now();
    interface ImageAnalysisOut {
      title: string;
      disasterType: string;
      regionName: string;
      summary: string;
      findings: string[];
      confidence: number;
    }

    const { response: agent1Resp } = await generateWithResilience(
      ai,
      "Image Analysis Agent",
      {
        contents: {
          parts: [
            imagePart,
            {
              text: `You are the Image Analysis Agent in DisasterAI, an emergency command centre. Inspect this disaster photograph carefully. ${hintText}
Extract factual visual evidence visible in the image (waterlines, structural collapse, road blockage, debris, vehicles, terrain, rescue presence). Provide a concise incident title, disasterType, regionName, summary (2 sentences), 3-5 concrete findings, and confidence (70-99).`,
            },
          ],
        },
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              disasterType: { type: Type.STRING },
              regionName: { type: Type.STRING },
              summary: { type: Type.STRING },
              findings: { type: Type.ARRAY, items: { type: Type.STRING } },
              confidence: { type: Type.INTEGER },
            },
            required: ["title", "disasterType", "regionName", "summary", "findings", "confidence"],
          },
        },
      },
      sessionModels
    );

    const agent1Data = parseJsonSafely<ImageAnalysisOut>(
      agent1Resp.text,
      "Image Analysis Agent"
    );

    const agent1Exec: AgentExecution = {
      id: "image_analysis",
      order: 1,
      name: "Image Analysis Agent",
      role: "Multimodal Visual Evidence Extraction",
      status: "completed",
      durationMs: Date.now() - t1,
      confidence: clamp(agent1Data.confidence || 92, 50, 99),
      summary: agent1Data.summary,
      findings: (agent1Data.findings || []).slice(0, 5),
      timestamp: new Date().toISOString(),
    };
    emitAgentDone(agent1Exec);

    // ---------------------------------------------------------
    // AGENT 2: Damage Assessment Agent (Multimodal + Agent 1)
    // ---------------------------------------------------------
    emitAgentStart(
      "damage_assessment",
      2,
      "Damage Assessment Agent",
      "Hydrological, Structural & Corridor Scoring"
    );
    const t2 = Date.now();
    interface DamageDomainRaw {
      severityScore: number;
      riskLevel: string;
      statusLabel: string;
      metrics: { label: string; value: string }[];
      observations: string[];
    }
    interface DamageAssessmentOut {
      summary: string;
      findings: string[];
      confidence: number;
      floodDamage: DamageDomainRaw;
      buildingDamage: DamageDomainRaw;
      roadDamage: DamageDomainRaw;
    }

    const { response: agent2Resp } = await generateWithResilience(
      ai,
      "Damage Assessment Agent",
      {
        contents: {
          parts: [
            imagePart,
            {
              text: `You are the Damage Assessment Agent in DisasterAI.
Prior Image Analysis findings: ${JSON.stringify(agent1Data)}
Score all three domains objectively based on what is actually visible in the image (if one domain is unaffected in the photo, score it Low e.g. 5-25):
1) floodDamage (inundation depth, extent %, flow/water hazard)
2) buildingDamage (structural integrity, affected structures, collapse risk)
3) roadDamage (corridor passability, debris/washout blockage)
Each domain needs severityScore (0-100), riskLevel ("High", "Medium", or "Low"), short statusLabel, exactly 3 concise metrics ({label, value}), and 2-3 engineering observations.`,
            },
          ],
        },
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              findings: { type: Type.ARRAY, items: { type: Type.STRING } },
              confidence: { type: Type.INTEGER },
              floodDamage: {
                type: Type.OBJECT,
                properties: {
                  severityScore: { type: Type.INTEGER },
                  riskLevel: { type: Type.STRING },
                  statusLabel: { type: Type.STRING },
                  metrics: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        label: { type: Type.STRING },
                        value: { type: Type.STRING },
                      },
                      required: ["label", "value"],
                    },
                  },
                  observations: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ["severityScore", "riskLevel", "statusLabel", "metrics", "observations"],
              },
              buildingDamage: {
                type: Type.OBJECT,
                properties: {
                  severityScore: { type: Type.INTEGER },
                  riskLevel: { type: Type.STRING },
                  statusLabel: { type: Type.STRING },
                  metrics: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        label: { type: Type.STRING },
                        value: { type: Type.STRING },
                      },
                      required: ["label", "value"],
                    },
                  },
                  observations: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ["severityScore", "riskLevel", "statusLabel", "metrics", "observations"],
              },
              roadDamage: {
                type: Type.OBJECT,
                properties: {
                  severityScore: { type: Type.INTEGER },
                  riskLevel: { type: Type.STRING },
                  statusLabel: { type: Type.STRING },
                  metrics: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        label: { type: Type.STRING },
                        value: { type: Type.STRING },
                      },
                      required: ["label", "value"],
                    },
                  },
                  observations: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ["severityScore", "riskLevel", "statusLabel", "metrics", "observations"],
              },
            },
            required: [
              "summary",
              "findings",
              "confidence",
              "floodDamage",
              "buildingDamage",
              "roadDamage",
            ],
          },
        },
      },
      sessionModels
    );

    const agent2Data = parseJsonSafely<DamageAssessmentOut>(
      agent2Resp.text,
      "Damage Assessment Agent"
    );

    const normalizeDomain = (d: DamageDomainRaw): DamageDomain => ({
      severityScore: clamp(d.severityScore, 0, 100),
      riskLevel: normalizeRisk(d.riskLevel),
      statusLabel: d.statusLabel,
      metrics: (d.metrics || []).slice(0, 3),
      observations: (d.observations || []).slice(0, 3),
    });

    const floodDamage = normalizeDomain(agent2Data.floodDamage);
    const buildingDamage = normalizeDomain(agent2Data.buildingDamage);
    const roadDamage = normalizeDomain(agent2Data.roadDamage);

    const agent2Exec: AgentExecution = {
      id: "damage_assessment",
      order: 2,
      name: "Damage Assessment Agent",
      role: "Hydrological, Structural & Corridor Scoring",
      status: "completed",
      durationMs: Date.now() - t2,
      confidence: clamp(agent2Data.confidence || 91, 50, 99),
      summary: agent2Data.summary,
      findings: (agent2Data.findings || []).slice(0, 5),
      timestamp: new Date().toISOString(),
    };
    emitAgentDone(agent2Exec);

    // ---------------------------------------------------------
    // AGENT 3: Geospatial Analysis Agent
    // ---------------------------------------------------------
    emitAgentStart(
      "geospatial_analysis",
      3,
      "Geospatial Analysis Agent",
      "Sector Perimeter & Hub Proximity Mapping"
    );
    const t3 = Date.now();
    interface GeoOut {
      summary: string;
      findings: string[];
      confidence: number;
      centerCoordinates: { lat: number; lng: number };
      affectedLocations: {
        id: string;
        name: string;
        sectorCode: string;
        riskLevel: string;
        x: number;
        y: number;
        hazardType: string;
        estimatedAffected: number;
        accessStatus: string;
        description: string;
      }[];
      emergencyCentres: {
        id: string;
        name: string;
        type: string;
        x: number;
        y: number;
        status: string;
        availableUnits: number;
        distanceKm: string;
        capabilities: string[];
      }[];
    }

    const { response: agent3Resp } = await generateWithResilience(
      ai,
      "Geospatial Analysis Agent",
      {
        contents: `You are the Geospatial Analysis Agent in DisasterAI.
Scene: ${JSON.stringify(agent1Data)}
Damage Scores: Flood ${floodDamage.severityScore}, Building ${buildingDamage.severityScore}, Road ${roadDamage.severityScore}.
${hintText}
Generate a tactical sector map layout for OpenStreetMap:
- centerCoordinates: ${
          hasSuppliedCoords
            ? `MUST use exact supplied coordinates lat=${suppliedCoordinates!.lat}, lng=${suppliedCoordinates!.lng}.`
            : "realistic lat/lng for this type of terrain/region."
        }
- affectedLocations: exactly 4 distinct affected zones mapped inside normalized x (22-78) and y (22-78) map grid coordinates, avoiding overlapping positions. Include a mix of High/Medium/Low risk zones appropriate to the disaster.
- emergencyCentres: exactly 4 emergency hubs placed around the perimeter (x between 12-88, y between 12-88, separated from affected zones): one "Hospital", one "Fire & Rescue", one "Relief Shelter", and one "Helipad Staging".`,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              findings: { type: Type.ARRAY, items: { type: Type.STRING } },
              confidence: { type: Type.INTEGER },
              centerCoordinates: {
                type: Type.OBJECT,
                properties: {
                  lat: { type: Type.NUMBER },
                  lng: { type: Type.NUMBER },
                },
                required: ["lat", "lng"],
              },
              affectedLocations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    name: { type: Type.STRING },
                    sectorCode: { type: Type.STRING },
                    riskLevel: { type: Type.STRING },
                    x: { type: Type.INTEGER },
                    y: { type: Type.INTEGER },
                    hazardType: { type: Type.STRING },
                    estimatedAffected: { type: Type.INTEGER },
                    accessStatus: { type: Type.STRING },
                    description: { type: Type.STRING },
                  },
                  required: [
                    "id",
                    "name",
                    "sectorCode",
                    "riskLevel",
                    "x",
                    "y",
                    "hazardType",
                    "estimatedAffected",
                    "accessStatus",
                    "description",
                  ],
                },
              },
              emergencyCentres: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    name: { type: Type.STRING },
                    type: { type: Type.STRING },
                    x: { type: Type.INTEGER },
                    y: { type: Type.INTEGER },
                    status: { type: Type.STRING },
                    availableUnits: { type: Type.INTEGER },
                    distanceKm: { type: Type.STRING },
                    capabilities: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: [
                    "id",
                    "name",
                    "type",
                    "x",
                    "y",
                    "status",
                    "availableUnits",
                    "distanceKm",
                    "capabilities",
                  ],
                },
              },
            },
            required: [
              "summary",
              "findings",
              "confidence",
              "centerCoordinates",
              "affectedLocations",
              "emergencyCentres",
            ],
          },
        },
      },
      sessionModels
    );

    const agent3Data = parseJsonSafely<GeoOut>(
      agent3Resp.text,
      "Geospatial Analysis Agent"
    );

    const centerLat = hasSuppliedCoords
      ? Number(suppliedCoordinates!.lat)
      : Number(agent3Data.centerCoordinates?.lat) || 34.0522;
    const centerLng = hasSuppliedCoords
      ? Number(suppliedCoordinates!.lng)
      : Number(agent3Data.centerCoordinates?.lng) || -118.2437;

    const validCentreTypes = ["Hospital", "Fire & Rescue", "Relief Shelter", "Helipad Staging"] as const;
    const emergencyCentres: EmergencyCentre[] = (agent3Data.emergencyCentres || [])
      .slice(0, 4)
      .map((c, idx) => {
        const x = clamp(c.x || 18 + idx * 20, 10, 90);
        const y = clamp(c.y || 18 + (idx % 2) * 60, 10, 90);
        const matchedType =
          validCentreTypes.find((t) =>
            c.type.toLowerCase().includes(t.split(" ")[0].toLowerCase())
          ) || validCentreTypes[idx % 4];
        const status: EmergencyCentre["status"] = c.status.toLowerCase().includes("cap")
          ? "At Capacity"
          : c.status.toLowerCase().includes("stag")
          ? "Staging"
          : "Operational";
        return {
          id: c.id || `ctr-${idx + 1}`,
          name: c.name,
          type: matchedType,
          x,
          y,
          lat: Number((centerLat + (50 - y) * 0.00045).toFixed(5)),
          lng: Number((centerLng + (x - 50) * 0.00055).toFixed(5)),
          status,
          availableUnits: clamp(c.availableUnits || 3, 1, 24),
          distanceKm: c.distanceKm || `${(1.2 + idx * 0.7).toFixed(1)} km`,
          capabilities: (c.capabilities || []).slice(0, 3),
        };
      });

    const affectedLocations: AffectedLocation[] = (agent3Data.affectedLocations || [])
      .slice(0, 4)
      .map((l, idx) => {
        const x = clamp(l.x || 30 + idx * 14, 18, 82);
        const y = clamp(l.y || 32 + (idx % 2) * 26, 18, 82);
        const hazardType: AffectedLocation["hazardType"] = l.hazardType
          .toLowerCase()
          .includes("flood")
          ? "Flood"
          : l.hazardType.toLowerCase().includes("struct")
          ? "Structural"
          : l.hazardType.toLowerCase().includes("road")
          ? "Roadway"
          : "Multi-Hazard";
        const accessStatus: AffectedLocation["accessStatus"] = l.accessStatus
          .toLowerCase()
          .includes("block")
          ? "Blocked"
          : l.accessStatus.toLowerCase().includes("pass")
          ? "Passable"
          : "Restricted";
        const fallbackCentre = emergencyCentres[idx % Math.max(1, emergencyCentres.length)];
        return {
          id: l.id || `loc-${idx + 1}`,
          name: l.name,
          sectorCode: l.sectorCode || `SEC-${String.fromCharCode(65 + idx)}1`,
          riskLevel: normalizeRisk(l.riskLevel),
          x,
          y,
          lat: Number((centerLat + (50 - y) * 0.00045).toFixed(5)),
          lng: Number((centerLng + (x - 50) * 0.00055).toFixed(5)),
          hazardType,
          estimatedAffected: clamp(l.estimatedAffected || 20, 1, 500),
          accessStatus,
          description: l.description,
          assignedCentreId: fallbackCentre?.id || "ctr-1",
        };
      });

    const agent3Exec: AgentExecution = {
      id: "geospatial_analysis",
      order: 3,
      name: "Geospatial Analysis Agent",
      role: "Sector Perimeter & Hub Proximity Mapping",
      status: "completed",
      durationMs: Date.now() - t3,
      confidence: clamp(agent3Data.confidence || 91, 50, 99),
      summary: agent3Data.summary,
      findings: (agent3Data.findings || []).slice(0, 5),
      timestamp: new Date().toISOString(),
    };
    emitAgentDone(agent3Exec);

    // ---------------------------------------------------------
    // AGENT 4: Prioritisation Agent
    // ---------------------------------------------------------
    emitAgentStart(
      "prioritisation",
      4,
      "Prioritisation Agent",
      "Life-Safety Triage & Risk Classification"
    );
    const t4 = Date.now();
    interface PriorityOut {
      overallRisk: string;
      overallSeverityIndex: number;
      summary: string;
      findings: string[];
      confidence: number;
      locationRiskOverrides: { locationId: string; riskLevel: string }[];
    }

    const { response: agent4Resp } = await generateWithResilience(
      ai,
      "Prioritisation Agent",
      {
        contents: `You are the Prioritisation Agent in DisasterAI.
Synthesize life-safety triage across:
Image Analysis: ${agent1Data.summary}
Damage Scores: Flood ${floodDamage.severityScore} (${floodDamage.riskLevel}), Building ${buildingDamage.severityScore} (${buildingDamage.riskLevel}), Road ${roadDamage.severityScore} (${roadDamage.riskLevel}).
Locations: ${JSON.stringify(affectedLocations.map((l) => ({ id: l.id, name: l.name, risk: l.riskLevel, affected: l.estimatedAffected, access: l.accessStatus })))}
Determine overallRisk ("High", "Medium", or "Low"), overallSeverityIndex (0-100), triage summary, 3-4 ranked priority findings, and final riskLevel for each locationId.`,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overallRisk: { type: Type.STRING },
              overallSeverityIndex: { type: Type.INTEGER },
              summary: { type: Type.STRING },
              findings: { type: Type.ARRAY, items: { type: Type.STRING } },
              confidence: { type: Type.INTEGER },
              locationRiskOverrides: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    locationId: { type: Type.STRING },
                    riskLevel: { type: Type.STRING },
                  },
                  required: ["locationId", "riskLevel"],
                },
              },
            },
            required: [
              "overallRisk",
              "overallSeverityIndex",
              "summary",
              "findings",
              "confidence",
              "locationRiskOverrides",
            ],
          },
        },
      },
      sessionModels
    );

    const agent4Data = parseJsonSafely<PriorityOut>(
      agent4Resp.text,
      "Prioritisation Agent"
    );

    for (const ov of agent4Data.locationRiskOverrides || []) {
      const target = affectedLocations.find((l) => l.id === ov.locationId);
      if (target) {
        target.riskLevel = normalizeRisk(ov.riskLevel);
      }
    }

    const agent4Exec: AgentExecution = {
      id: "prioritisation",
      order: 4,
      name: "Prioritisation Agent",
      role: "Life-Safety Triage & Risk Classification",
      status: "completed",
      durationMs: Date.now() - t4,
      confidence: clamp(agent4Data.confidence || 94, 50, 99),
      summary: agent4Data.summary,
      findings: (agent4Data.findings || []).slice(0, 5),
      timestamp: new Date().toISOString(),
    };
    emitAgentDone(agent4Exec);

    // ---------------------------------------------------------
    // AGENT 5: Emergency Response Agent
    // ---------------------------------------------------------
    emitAgentStart(
      "emergency_response",
      5,
      "Emergency Response Agent",
      "Rescue Strategy & Unit Allocation"
    );
    const t5 = Date.now();
    interface ResponseOut {
      executiveSummary: string;
      summary: string;
      findings: string[];
      confidence: number;
      rescueRecommendations: {
        title: string;
        priority: string;
        targetLocationId: string;
        assignedCentreId: string;
        assignedUnit: string;
        etaMinutes: number;
        actionSteps: string[];
      }[];
    }

    const { response: agent5Resp } = await generateWithResilience(
      ai,
      "Emergency Response Agent",
      {
        contents: `You are the Emergency Response Agent in DisasterAI.
Overall Risk: ${agent4Data.overallRisk} (${agent4Data.overallSeverityIndex}/100).
Damage Summary: ${agent2Data.summary}
Affected Locations: ${JSON.stringify(affectedLocations.map((l) => ({ id: l.id, name: l.name, risk: l.riskLevel, access: l.accessStatus })))}
Emergency Centres: ${JSON.stringify(emergencyCentres.map((c) => ({ id: c.id, name: c.name, type: c.type, capabilities: c.capabilities })))}
Produce:
- executiveSummary (2-3 crisp command sentences summarizing the situation and primary action plan)
- agent summary & 3-4 tactical findings
- 3 to 4 concrete rescueRecommendations matching exact targetLocationId and assignedCentreId from the lists above, with realistic assignedUnit, etaMinutes (4-30), and 2-3 specific actionSteps.`,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              executiveSummary: { type: Type.STRING },
              summary: { type: Type.STRING },
              findings: { type: Type.ARRAY, items: { type: Type.STRING } },
              confidence: { type: Type.INTEGER },
              rescueRecommendations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    priority: { type: Type.STRING },
                    targetLocationId: { type: Type.STRING },
                    assignedCentreId: { type: Type.STRING },
                    assignedUnit: { type: Type.STRING },
                    etaMinutes: { type: Type.INTEGER },
                    actionSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: [
                    "title",
                    "priority",
                    "targetLocationId",
                    "assignedCentreId",
                    "assignedUnit",
                    "etaMinutes",
                    "actionSteps",
                  ],
                },
              },
            },
            required: [
              "executiveSummary",
              "summary",
              "findings",
              "confidence",
              "rescueRecommendations",
            ],
          },
        },
      },
      sessionModels
    );

    const agent5Data = parseJsonSafely<ResponseOut>(
      agent5Resp.text,
      "Emergency Response Agent"
    );

    const rescueRecommendations: RescueRecommendation[] = (
      agent5Data.rescueRecommendations || []
    )
      .slice(0, 5)
      .map((rec, idx) => {
        const loc =
          affectedLocations.find((l) => l.id === rec.targetLocationId) ||
          affectedLocations[idx % Math.max(1, affectedLocations.length)];
        const ctr =
          emergencyCentres.find((c) => c.id === rec.assignedCentreId) ||
          emergencyCentres[idx % Math.max(1, emergencyCentres.length)];

        if (loc && ctr) {
          loc.assignedCentreId = ctr.id;
        }

        return {
          id: `rec-live-${Date.now()}-${idx}`,
          title: rec.title,
          priority: normalizeRisk(rec.priority),
          targetLocationId: loc?.id || "",
          targetLocationName: loc?.name || "Target Sector",
          assignedCentreId: ctr?.id || "",
          assignedCentreName: ctr?.name || "Staging Hub",
          assignedUnit: rec.assignedUnit,
          etaMinutes: clamp(rec.etaMinutes || 12, 3, 60),
          actionSteps: (rec.actionSteps || []).slice(0, 3),
          dispatchStatus: "Recommended",
        };
      });

    const agent5Exec: AgentExecution = {
      id: "emergency_response",
      order: 5,
      name: "Emergency Response Agent",
      role: "Rescue Strategy & Unit Allocation",
      status: "completed",
      durationMs: Date.now() - t5,
      confidence: clamp(agent5Data.confidence || 93, 50, 99),
      summary: agent5Data.summary,
      findings: (agent5Data.findings || []).slice(0, 5),
      timestamp: new Date().toISOString(),
    };
    emitAgentDone(agent5Exec);

    const assessment: DisasterAssessment = {
      id: `live-${Date.now()}`,
      title: agent1Data.title || "Uploaded Reconnaissance Assessment",
      incidentCode: `INC-2026-${Math.floor(100 + Math.random() * 899)}`,
      isDemo: false,
      analyzedAt: new Date().toISOString(),
      imageUrl: previewDataUrl || "",
      imageSourceLabel: fileName ? `Live Analysis · ${fileName}` : "Live Analysis · Uploaded Frame",
      disasterType: agent1Data.disasterType,
      overallRisk: normalizeRisk(agent4Data.overallRisk),
      overallSeverityIndex: clamp(agent4Data.overallSeverityIndex || 70, 5, 100),
      executiveSummary: agent5Data.executiveSummary,
      regionName: agent1Data.regionName,
      coordinateSource: hasSuppliedCoords ? "supplied" : "ai_inferred",
      centerCoordinates: { lat: centerLat, lng: centerLng },
      floodDamage,
      buildingDamage,
      roadDamage,
      agents: [agent1Exec, agent2Exec, agent3Exec, agent4Exec, agent5Exec],
      affectedLocations,
      emergencyCentres,
      rescueRecommendations,
    };

    sendEvent("complete", { assessment });
    res.end();
  } catch (err) {
    console.error("Assessment pipeline error:", err);
    sendEvent("error", { message: formatErrorForClient(err) });
    res.end();
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`DisasterAI server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
