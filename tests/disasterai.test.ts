import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ThinkingLevel } from "@google/genai";
import {
  PRIMARY_MODEL,
  FALLBACK_MODELS,
  MODEL_CHAIN,
  buildModelConfig,
  generateWithResilience,
  parseJsonSafely,
  normalizeRisk,
  formatErrorForClient,
  validateAssessmentInput,
  hasValidImageMagicBytes,
} from "../src/server/geminiResilience.js";
import {
  clearAssessmentPipelineCache,
  runAssessmentPipeline,
} from "../src/server/assessmentPipeline.js";
import { DEMO_INCIDENTS } from "../src/data/demoIncidents.js";
import {
  buildMarkdownReport,
  buildHtmlDossier,
} from "../src/utils/reportBuilders.js";
import {
  computeTargetDimensions,
  estimateDataUrlBytes,
  formatByteSize,
  validateCoordinateInputs,
} from "../src/utils/imageOptimizer.js";
import { createDisasterAiApp } from "../server.js";

// Valid minimal 4-byte JPEG & 8-byte PNG signatures encoded as base64
const VALID_JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString("base64");
const VALID_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
]).toString("base64");

function createMockFiveAgentAi() {
  let callCount = 0;
  const calledAgents: string[] = [];

  const client = {
    models: {
      generateContent: async (req: {
        model: string;
        contents: unknown;
        config?: unknown;
      }) => {
        callCount++;
        const serialized = JSON.stringify(req.contents);

        if (serialized.includes("Image Analysis Agent")) {
          calledAgents.push("image_analysis");
          return {
            text: JSON.stringify({
              title: "Harbor Flood Breach",
              disasterType: "Coastal Flooding",
              regionName: "Harbor District",
              summary: "Floodwaters surround residential blocks along the waterfront.",
              findings: ["Standing water > 1.2m", "Vehicles submerged"],
              confidence: 94,
            }),
          };
        }

        if (serialized.includes("Damage Assessment Agent")) {
          calledAgents.push("damage_assessment");
          return {
            text: JSON.stringify({
              summary: "Severe flood impact and moderate corridor disruption.",
              findings: ["Lower floors flooded", "Arterial road submerged"],
              confidence: 92,
              floodDamage: {
                severityScore: 120, // verify clamping to 100
                riskLevel: "CRITICAL",
                statusLabel: "Severe Surge",
                metrics: [
                  { label: "Depth", value: "1.5m" },
                  { label: "Extent", value: "70%" },
                  { label: "Flow", value: "Moderate" },
                ],
                observations: ["Storm drain backflow observed"],
              },
              buildingDamage: {
                severityScore: 55,
                riskLevel: "Medium",
                statusLabel: "Ground Floor Exposure",
                metrics: [
                  { label: "Affected", value: "12" },
                  { label: "Roof Integrity", value: "Intact" },
                  { label: "Collapse Risk", value: "Low" },
                ],
                observations: ["Water intrusion at ground level"],
              },
              roadDamage: {
                severityScore: 78,
                riskLevel: "High",
                statusLabel: "Corridor Submerged",
                metrics: [
                  { label: "Blocked", value: "2 lanes" },
                  { label: "Detour", value: "West Ave" },
                  { label: "Debris", value: "High" },
                ],
                observations: ["Primary avenue impassable to sedans"],
              },
            }),
          };
        }

        if (serialized.includes("Geospatial Analysis Agent")) {
          calledAgents.push("geospatial_analysis");
          return {
            text: JSON.stringify({
              summary: "Mapped 4 impacted sectors and 4 staging centres.",
              findings: ["Eastern seawall zone isolated"],
              confidence: 91,
              centerCoordinates: { lat: 10.0, lng: 10.0 },
              affectedLocations: [
                {
                  id: "loc-1",
                  name: "Pier Sector",
                  sectorCode: "SEC-A1",
                  riskLevel: "High",
                  x: 45,
                  y: 48,
                  hazardType: "Flood",
                  estimatedAffected: 80,
                  accessStatus: "Blocked",
                  description: "Deep standing water blocking egress.",
                },
              ],
              emergencyCentres: [
                {
                  id: "ctr-1",
                  name: "Harbor General Hospital",
                  type: "Hospital",
                  x: 20,
                  y: 22,
                  status: "Operational",
                  availableUnits: 6,
                  distanceKm: "1.4 km",
                  capabilities: ["Trauma ER", "Water Rescue Staging"],
                },
              ],
            }),
          };
        }

        if (serialized.includes("Prioritisation Agent")) {
          calledAgents.push("prioritisation");
          return {
            text: JSON.stringify({
              overallRisk: "High",
              overallSeverityIndex: 84,
              summary: "Immediate swift-water extraction prioritized at Pier Sector.",
              findings: ["Pier Sector requires immediate boats"],
              confidence: 95,
              locationRiskOverrides: [{ locationId: "loc-1", riskLevel: "High" }],
            }),
          };
        }

        calledAgents.push("emergency_response");
        return {
          text: JSON.stringify({
            executiveSummary: "Deploy Swift-Water Unit 4 immediately to Pier Sector.",
            summary: "Assigned boat rescue and ambulance staging.",
            findings: ["Unit 4 ETA 7 minutes"],
            confidence: 93,
            rescueRecommendations: [
              {
                title: "Boat Evacuation — Pier Sector",
                priority: "High",
                targetLocationId: "loc-1",
                assignedCentreId: "ctr-1",
                assignedUnit: "Swift-Water Unit 4",
                etaMinutes: 7,
                actionSteps: ["Launch inflatable craft", "Triage evacuees at dock"],
              },
            ],
          }),
        };
      },
    },
  };

  return {
    client,
    getCallCount: () => callCount,
    getCalledAgents: () => calledAgents,
  };
}

test("buildModelConfig sets appropriate thinkingConfig per model family", () => {
  const base = {
    responseMimeType: "application/json",
    thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
  };

  const cfg3 = buildModelConfig("gemini-3.1-flash-lite", base);
  assert.deepEqual(cfg3.thinkingConfig, { thinkingLevel: ThinkingLevel.MINIMAL });

  const cfg25 = buildModelConfig("gemini-2.5-flash", base);
  assert.equal("thinkingConfig" in cfg25, false);

  const cfg4 = buildModelConfig("gemini-4-hydrogen", base);
  assert.deepEqual(cfg4.thinkingConfig, { thinkingLevel: ThinkingLevel.LOW });
});

test("generateWithResilience retries transient 503 and succeeds on same model", async () => {
  let calls = 0;
  const mockAi = {
    models: {
      generateContent: async ({ model }: { model: string }) => {
        calls++;
        if (calls < 3) {
          const err = Object.assign(new Error("503 UNAVAILABLE: high demand"), {
            status: 503,
          });
          throw err;
        }
        return { text: JSON.stringify({ ok: true, model }) };
      },
    },
  };

  const result = await generateWithResilience(
    mockAi,
    "UnitTestAgent",
    { contents: "test", config: {} },
    { baseBackoffMs: 0, sleep: async () => {} }
  );

  assert.equal(calls, 3);
  assert.equal(result.model, PRIMARY_MODEL);
});

test("generateWithResilience switches to fallback model after primary 503 exhaustion and promotes it", async () => {
  const seenModels: string[] = [];
  const mockAi = {
    models: {
      generateContent: async ({ model }: { model: string }) => {
        seenModels.push(model);
        if (model === PRIMARY_MODEL) {
          throw Object.assign(new Error("503 UNAVAILABLE"), { status: 503 });
        }
        return { text: JSON.stringify({ ok: true, model }) };
      },
    },
  };

  const sessionModels = [...MODEL_CHAIN];
  const first = await generateWithResilience(
    mockAi,
    "Agent1",
    { contents: "c1", config: {} },
    { sessionModels, baseBackoffMs: 0, sleep: async () => {} }
  );

  assert.equal(first.model, FALLBACK_MODELS[0]);
  assert.equal(sessionModels[0], FALLBACK_MODELS[0]);

  const second = await generateWithResilience(
    mockAi,
    "Agent2",
    { contents: "c2", config: {} },
    { sessionModels, baseBackoffMs: 0, sleep: async () => {} }
  );

  assert.equal(second.model, FALLBACK_MODELS[0]);
  assert.deepEqual(seenModels, [
    PRIMARY_MODEL,
    PRIMARY_MODEL,
    PRIMARY_MODEL,
    FALLBACK_MODELS[0],
    FALLBACK_MODELS[0],
  ]);
});

test("generateWithResilience handles 429 rate limits and fails cleanly without fake data when all models fail", async () => {
  const seenModels: string[] = [];
  const mockAi = {
    models: {
      generateContent: async ({ model }: { model: string }) => {
        seenModels.push(model);
        throw Object.assign(new Error("429 RESOURCE_EXHAUSTED"), { status: 429 });
      },
    },
  };

  await assert.rejects(
    () =>
      generateWithResilience(
        mockAi,
        "ExhaustedAgent",
        { contents: "c", config: {} },
        { baseBackoffMs: 0, sleep: async () => {} }
      ),
    /429/
  );

  assert.equal(seenModels.length, 7);
  const friendly = formatErrorForClient({ status: 503, message: "503 UNAVAILABLE" });
  assert.match(friendly, /503 UNAVAILABLE/);
});

test("generateWithResilience fails fast on 403 authentication error without retrying or falling back", async () => {
  let calls = 0;
  const mockAi = {
    models: {
      generateContent: async () => {
        calls++;
        throw Object.assign(new Error("403 PERMISSION_DENIED"), { status: 403 });
      },
    },
  };

  await assert.rejects(
    () =>
      generateWithResilience(
        mockAi,
        "AuthFailAgent",
        { contents: "c", config: {} },
        { baseBackoffMs: 0, sleep: async () => {} }
      ),
    /403/
  );
  assert.equal(calls, 1);
});

test("validateAssessmentInput enforces magic bytes, MIME, coordinates, and safe preview URI", () => {
  assert.equal(hasValidImageMagicBytes(VALID_JPEG_BASE64, "image/jpeg"), true);
  assert.equal(hasValidImageMagicBytes(VALID_PNG_BASE64, "image/png"), true);
  assert.equal(hasValidImageMagicBytes(VALID_JPEG_BASE64, "image/png"), false);

  const valid = validateAssessmentInput({
    imageBase64: `data:image/jpeg;base64,${VALID_JPEG_BASE64}`,
    mimeType: "image/jpeg",
    fileName: "flood<scene>.jpg",
    sectorHint: "  Lower\x00 Harbor  ",
    previewDataUrl: "javascript:alert(1)",
    suppliedCoordinates: { lat: 37.7749, lng: -122.4194 },
  });

  assert.equal(valid.cleanBase64, VALID_JPEG_BASE64);
  assert.equal(valid.fileName, "floodscene.jpg");
  assert.equal(valid.sectorHint, "Lower Harbor");
  assert.equal(valid.safePreviewDataUrl, "");
  assert.deepEqual(valid.suppliedCoordinates, { lat: 37.7749, lng: -122.4194 });

  const validPreview = validateAssessmentInput({
    imageBase64: VALID_PNG_BASE64,
    mimeType: "image/png",
    previewDataUrl: `data:image/png;base64,${VALID_PNG_BASE64}`,
  });
  assert.equal(
    validPreview.safePreviewDataUrl,
    `data:image/png;base64,${VALID_PNG_BASE64}`
  );

  // Reject spoofed file bytes masquerading as PNG
  const spoofedBase64 = Buffer.from("<script>alert(1)</script>").toString("base64");
  assert.throws(
    () =>
      validateAssessmentInput({
        imageBase64: spoofedBase64,
        mimeType: "image/png",
      }),
    /do not match a valid JPG or PNG/
  );

  assert.throws(
    () =>
      validateAssessmentInput({
        imageBase64: VALID_JPEG_BASE64,
        mimeType: "image/gif",
      }),
    /Only JPG and PNG/
  );

  assert.throws(
    () =>
      validateAssessmentInput({
        imageBase64: VALID_PNG_BASE64,
        mimeType: "image/png",
        suppliedCoordinates: { lat: 95, lng: -122.4 },
      }),
    /Invalid supplied coordinates/
  );
});

test("runAssessmentPipeline executes all 5 agents, preserves supplied GPS, and deduplicates cached runs", async () => {
  clearAssessmentPipelineCache();
  const mock = createMockFiveAgentAi();
  const updates: string[] = [];

  const input = validateAssessmentInput({
    imageBase64: VALID_JPEG_BASE64,
    mimeType: "image/jpeg",
    fileName: "harbor.jpg",
    sectorHint: "Harbor District",
    suppliedCoordinates: { lat: 37.7749, lng: -122.4194 },
  });

  const first = await runAssessmentPipeline(mock.client, input, {
    baseBackoffMs: 0,
    sleep: async () => {},
    onAgentUpdate: (ag) => updates.push(`${ag.id}:${ag.status}`),
  });

  assert.equal(mock.getCallCount(), 5);
  assert.equal(first.agents.length, 5);
  assert.equal(first.floodDamage.severityScore, 100);
  assert.equal(first.floodDamage.riskLevel, "High");
  assert.equal(first.coordinateSource, "supplied");
  assert.deepEqual(first.centerCoordinates, { lat: 37.7749, lng: -122.4194 });
  assert.ok(updates.includes("image_analysis:completed"));
  assert.ok(updates.includes("emergency_response:completed"));

  // Second identical submission should hit content-hash cache with 0 extra Gemini calls
  const second = await runAssessmentPipeline(mock.client, input, {
    baseBackoffMs: 0,
    sleep: async () => {},
  });
  assert.equal(mock.getCallCount(), 5);
  assert.equal(second.title, first.title);
});

test("runAssessmentPipeline aborts cleanly if client disconnects mid-pipeline", async () => {
  clearAssessmentPipelineCache();
  const mock = createMockFiveAgentAi();
  const input = validateAssessmentInput({
    imageBase64: VALID_PNG_BASE64,
    mimeType: "image/png",
    sectorHint: "Abort Test",
  });

  await assert.rejects(
    () =>
      runAssessmentPipeline(mock.client, input, {
        bypassCache: true,
        shouldAbort: () => mock.getCallCount() >= 2,
      }),
    /Client disconnected/
  );

  // Stopped right after parallel Agents 1 & 2, preventing Agents 3/4/5 from running
  assert.equal(mock.getCallCount(), 2);
});

test("imageOptimizer helpers resize oversized dimensions and validate coordinates", () => {
  assert.deepEqual(computeTargetDimensions(800, 600), {
    width: 800,
    height: 600,
    resized: false,
  });
  assert.deepEqual(computeTargetDimensions(3200, 1600, 1600), {
    width: 1600,
    height: 800,
    resized: true,
  });
  assert.equal(formatByteSize(1536), "2 KB");
  assert.equal(formatByteSize(2 * 1024 * 1024), "2.0 MB");
  assert.ok(estimateDataUrlBytes(`data:image/png;base64,${VALID_PNG_BASE64}`) > 0);

  assert.deepEqual(validateCoordinateInputs("", ""), {});
  assert.match(validateCoordinateInputs("37.7", "").error || "", /both Latitude and Longitude/);
  assert.match(validateCoordinateInputs("91", "10").error || "", /Lat -90..90/);
  assert.deepEqual(validateCoordinateInputs("29.3013", "-94.7977"), {
    coordinates: { lat: 29.3013, lng: -94.7977 },
  });
});

test("parseJsonSafely strips markdown code fences and normalizeRisk maps tiers", () => {
  const parsed = parseJsonSafely<{ status: string }>(
    '```json\n{"status":"ok"}\n```',
    "TestAgent"
  );
  assert.equal(parsed.status, "ok");

  assert.equal(normalizeRisk("CRITICAL"), "High");
  assert.equal(normalizeRisk("Moderate"), "Medium");
  assert.equal(normalizeRisk("minimal"), "Low");
});

test("report generators escape HTML payloads and cover all demo incidents cleanly", () => {
  for (const incident of DEMO_INCIDENTS) {
    const md = buildMarkdownReport(incident);
    assert.match(md, /Flood Assessment/);
    assert.match(md, /Building Structural Assessment/);
    assert.match(md, /Road & Corridor Assessment/);
    assert.equal(incident.agents.length, 5);
    for (const ag of incident.agents) {
      assert.ok(md.includes(ag.name), `Markdown missing ${ag.name}`);
    }
  }

  const xssSample = structuredClone(DEMO_INCIDENTS[0]);
  xssSample.title = 'Sector <script>alert("xss")</script> Surge';
  xssSample.executiveSummary = `Watch out 'onclick=alert(1)'`;
  const html = buildHtmlDossier(xssSample);
  assert.equal(html.includes("<script>"), false);
  assert.equal(html.includes("&lt;script&gt;"), true);
  assert.equal(html.includes("&#39;onclick=alert(1)&#39;"), true);
});

test("Express app serves /api/health with security headers and validates /api/assess-stream", async () => {
  const app = createDisasterAiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(healthRes.headers.get("referrer-policy"), "no-referrer");
    assert.ok(healthRes.headers.get("permissions-policy"));
    const healthJson = (await healthRes.json()) as { ok: boolean; primaryModel: string };
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.primaryModel, PRIMARY_MODEL);

    const badJsonRes = await fetch(`${baseUrl}/api/assess-stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad json",
    });
    assert.equal(badJsonRes.status, 400);

    const badMimeRes = await fetch(`${baseUrl}/api/assess-stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imageBase64: VALID_JPEG_BASE64, mimeType: "image/gif" }),
    });
    const sseText = await badMimeRes.text();
    assert.match(sseText, /event: error/);
    assert.match(sseText, /Only JPG and PNG/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
