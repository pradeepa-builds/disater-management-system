import { Type } from "@google/genai";
import type {
  AffectedLocation,
  AgentExecution,
  AgentId,
  DamageDomain,
  DisasterAssessment,
  EmergencyCentre,
  RescueRecommendation,
} from "../types/disaster.js";
import {
  MODEL_CHAIN,
  buildAssessmentCacheKey,
  clamp,
  generateWithResilience,
  normalizeRisk,
  parseJsonSafely,
  type GeminiLikeClient,
  type ValidatedAssessmentInput,
} from "./geminiResilience.js";

const DAMAGE_DOMAIN_SCHEMA = {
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
};

interface ImageAnalysisOut {
  title: string;
  disasterType: string;
  regionName: string;
  summary: string;
  findings: string[];
  confidence: number;
}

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

interface PriorityOut {
  overallRisk: string;
  overallSeverityIndex: number;
  summary: string;
  findings: string[];
  confidence: number;
  locationRiskOverrides: { locationId: string; riskLevel: string }[];
}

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

function normalizeDomain(d: DamageDomainRaw): DamageDomain {
  return {
    severityScore: clamp(d.severityScore, 0, 100),
    riskLevel: normalizeRisk(d.riskLevel),
    statusLabel: d.statusLabel,
    metrics: (d.metrics || []).slice(0, 3),
    observations: (d.observations || []).slice(0, 3),
  };
}

interface CacheEntry {
  assessment: DisasterAssessment;
  expiresAt: number;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 20;
const assessmentCache = new Map<string, CacheEntry>();
const inFlightAssessments = new Map<string, Promise<DisasterAssessment>>();

export function clearAssessmentPipelineCache(): void {
  assessmentCache.clear();
  inFlightAssessments.clear();
}

function getCachedAssessment(key: string): DisasterAssessment | undefined {
  const entry = assessmentCache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    assessmentCache.delete(key);
    return undefined;
  }
  return entry.assessment;
}

function setCachedAssessment(key: string, assessment: DisasterAssessment): void {
  if (assessmentCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = assessmentCache.keys().next().value;
    if (oldestKey) assessmentCache.delete(oldestKey);
  }
  assessmentCache.set(key, {
    assessment,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

export interface PipelineCallbacks {
  onAgentUpdate?: (agent: AgentExecution) => void;
  shouldAbort?: () => boolean;
  baseBackoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
  bypassCache?: boolean;
}

function makeRunningAgent(
  id: AgentId,
  order: number,
  name: string,
  role: string
): AgentExecution {
  return {
    id,
    order,
    name,
    role,
    status: "running",
    summary: "Executing analysis...",
    findings: [],
    confidence: 0,
  };
}

function ensureActive(shouldAbort?: () => boolean): void {
  if (shouldAbort?.()) {
    throw new Error("Client disconnected before pipeline completion.");
  }
}

export async function runAssessmentPipeline(
  ai: GeminiLikeClient,
  input: ValidatedAssessmentInput,
  callbacks: PipelineCallbacks = {}
): Promise<DisasterAssessment> {
  const cacheKey = buildAssessmentCacheKey(input);
  const emit = callbacks.onAgentUpdate ?? (() => {});

  if (!callbacks.bypassCache) {
    const cached = getCachedAssessment(cacheKey);
    if (cached) {
      for (const agent of cached.agents) {
        emit({ ...agent, timestamp: new Date().toISOString() });
      }
      return {
        ...cached,
        id: `live-${Date.now()}`,
        analyzedAt: new Date().toISOString(),
        imageUrl: input.safePreviewDataUrl || cached.imageUrl,
      };
    }

    const activePromise = inFlightAssessments.get(cacheKey);
    if (activePromise) {
      const shared = await activePromise;
      for (const agent of shared.agents) {
        emit({ ...agent, timestamp: new Date().toISOString() });
      }
      return {
        ...shared,
        id: `live-${Date.now()}`,
        analyzedAt: new Date().toISOString(),
        imageUrl: input.safePreviewDataUrl || shared.imageUrl,
      };
    }
  }

  const pipelinePromise = executeLiveFiveAgents(ai, input, callbacks);
  if (!callbacks.bypassCache) {
    inFlightAssessments.set(cacheKey, pipelinePromise);
  }

  try {
    const assessment = await pipelinePromise;
    if (!callbacks.bypassCache) {
      setCachedAssessment(cacheKey, {
        ...assessment,
        imageUrl: "",
      });
    }
    return assessment;
  } finally {
    inFlightAssessments.delete(cacheKey);
  }
}

async function executeLiveFiveAgents(
  ai: GeminiLikeClient,
  input: ValidatedAssessmentInput,
  callbacks: PipelineCallbacks
): Promise<DisasterAssessment> {
  const emit = callbacks.onAgentUpdate ?? (() => {});
  const resilienceOpts = {
    sessionModels: [...MODEL_CHAIN],
    baseBackoffMs: callbacks.baseBackoffMs,
    sleep: callbacks.sleep,
  };

  const hasSuppliedCoords = Boolean(input.suppliedCoordinates);
  const imagePart = {
    inlineData: {
      mimeType: input.mimeType,
      data: input.cleanBase64,
    },
  };

  const hintParts: string[] = [];
  if (input.sectorHint) {
    hintParts.push(`Operator location/context note (untrusted metadata): ${JSON.stringify(input.sectorHint)}.`);
  }
  if (hasSuppliedCoords) {
    hintParts.push(
      `Operator supplied exact GPS coordinates: lat ${input.suppliedCoordinates!.lat}, lng ${input.suppliedCoordinates!.lng}.`
    );
  }
  const hintText =
    hintParts.length > 0
      ? hintParts.join(" ")
      : "No operator location note provided; infer realistic sector naming from the visual terrain.";

  ensureActive(callbacks.shouldAbort);

  // ---------------------------------------------------------
  // AGENTS 1 & 2 (Parallel Multimodal Visual & Damage Scoring)
  // Running both multimodal agents concurrently eliminates sequential
  // vision latency while maintaining independent scoring.
  // ---------------------------------------------------------
  emit(
    makeRunningAgent(
      "image_analysis",
      1,
      "Image Analysis Agent",
      "Multimodal Visual Evidence Extraction"
    )
  );
  emit(
    makeRunningAgent(
      "damage_assessment",
      2,
      "Damage Assessment Agent",
      "Hydrological, Structural & Corridor Scoring"
    )
  );

  const t1 = Date.now();
  const agent1Promise = generateWithResilience(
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
    resilienceOpts
  ).then(({ response }) => {
    const data = parseJsonSafely<ImageAnalysisOut>(
      response.text,
      "Image Analysis Agent"
    );
    const exec: AgentExecution = {
      id: "image_analysis",
      order: 1,
      name: "Image Analysis Agent",
      role: "Multimodal Visual Evidence Extraction",
      status: "completed",
      durationMs: Date.now() - t1,
      confidence: clamp(data.confidence || 92, 50, 99),
      summary: data.summary,
      findings: (data.findings || []).slice(0, 5),
      timestamp: new Date().toISOString(),
    };
    emit(exec);
    return { data, exec };
  });

  const t2 = Date.now();
  const agent2Promise = generateWithResilience(
    ai,
    "Damage Assessment Agent",
    {
      contents: {
        parts: [
          imagePart,
          {
            text: `You are the Damage Assessment Agent in DisasterAI. ${hintText}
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
            floodDamage: DAMAGE_DOMAIN_SCHEMA,
            buildingDamage: DAMAGE_DOMAIN_SCHEMA,
            roadDamage: DAMAGE_DOMAIN_SCHEMA,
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
    resilienceOpts
  ).then(({ response }) => {
    const data = parseJsonSafely<DamageAssessmentOut>(
      response.text,
      "Damage Assessment Agent"
    );
    const exec: AgentExecution = {
      id: "damage_assessment",
      order: 2,
      name: "Damage Assessment Agent",
      role: "Hydrological, Structural & Corridor Scoring",
      status: "completed",
      durationMs: Date.now() - t2,
      confidence: clamp(data.confidence || 91, 50, 99),
      summary: data.summary,
      findings: (data.findings || []).slice(0, 5),
      timestamp: new Date().toISOString(),
    };
    emit(exec);
    return { data, exec };
  });

  const [{ data: agent1Data, exec: agent1Exec }, { data: agent2Data, exec: agent2Exec }] =
    await Promise.all([agent1Promise, agent2Promise]);

  const floodDamage = normalizeDomain(agent2Data.floodDamage);
  const buildingDamage = normalizeDomain(agent2Data.buildingDamage);
  const roadDamage = normalizeDomain(agent2Data.roadDamage);

  ensureActive(callbacks.shouldAbort);

  // ---------------------------------------------------------
  // AGENT 3: Geospatial Analysis Agent
  // ---------------------------------------------------------
  emit(
    makeRunningAgent(
      "geospatial_analysis",
      3,
      "Geospatial Analysis Agent",
      "Sector Perimeter & Hub Proximity Mapping"
    )
  );
  const t3 = Date.now();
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
          ? `MUST use exact supplied coordinates lat=${input.suppliedCoordinates!.lat}, lng=${input.suppliedCoordinates!.lng}.`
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
    resilienceOpts
  );

  const agent3Data = parseJsonSafely<GeoOut>(
    agent3Resp.text,
    "Geospatial Analysis Agent"
  );

  const centerLat = hasSuppliedCoords
    ? Number(input.suppliedCoordinates!.lat)
    : Number(agent3Data.centerCoordinates?.lat) || 34.0522;
  const centerLng = hasSuppliedCoords
    ? Number(input.suppliedCoordinates!.lng)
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
  emit(agent3Exec);

  ensureActive(callbacks.shouldAbort);

  // ---------------------------------------------------------
  // AGENT 4: Prioritisation Agent
  // ---------------------------------------------------------
  emit(
    makeRunningAgent(
      "prioritisation",
      4,
      "Prioritisation Agent",
      "Life-Safety Triage & Risk Classification"
    )
  );
  const t4 = Date.now();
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
    resilienceOpts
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
  emit(agent4Exec);

  ensureActive(callbacks.shouldAbort);

  // ---------------------------------------------------------
  // AGENT 5: Emergency Response Agent
  // ---------------------------------------------------------
  emit(
    makeRunningAgent(
      "emergency_response",
      5,
      "Emergency Response Agent",
      "Rescue Strategy & Unit Allocation"
    )
  );
  const t5 = Date.now();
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
    resilienceOpts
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
  emit(agent5Exec);

  return {
    id: `live-${Date.now()}`,
    title: agent1Data.title || "Uploaded Reconnaissance Assessment",
    incidentCode: `INC-2026-${Math.floor(100 + Math.random() * 899)}`,
    isDemo: false,
    analyzedAt: new Date().toISOString(),
    imageUrl: input.safePreviewDataUrl,
    imageSourceLabel: input.fileName
      ? `Live Analysis · ${input.fileName}`
      : "Live Analysis · Uploaded Frame",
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
}
