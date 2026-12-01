import test from "node:test";
import assert from "node:assert/strict";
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
} from "../src/server/geminiResilience.js";
import { DEMO_INCIDENTS } from "../src/data/demoIncidents.js";
import {
  buildMarkdownReport,
  buildHtmlDossier,
} from "../src/components/ReportView.js";

test("buildModelConfig sets appropriate thinkingConfig per model family", () => {
  const base = { responseMimeType: "application/json", thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } };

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
          const err: any = new Error("503 UNAVAILABLE: high demand");
          err.status = 503;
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
          const err: any = new Error("503 UNAVAILABLE");
          err.status = 503;
          throw err;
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
        const err: any = new Error("429 RESOURCE_EXHAUSTED");
        err.status = 429;
        throw err;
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

  // 3 attempts on primary + 2 on first fallback + 2 on second fallback = 7 attempts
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
        const err: any = new Error("403 PERMISSION_DENIED");
        err.status = 403;
        throw err;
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

test("validateAssessmentInput enforces MIME, coordinates, size, and safe preview URI", () => {
  const valid = validateAssessmentInput({
    imageBase64: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
    mimeType: "image/jpeg",
    fileName: "flood<scene>.jpg",
    sectorHint: "  Lower Harbor  ",
    previewDataUrl: "javascript:alert(1)",
    suppliedCoordinates: { lat: 37.7749, lng: -122.4194 },
  });

  assert.equal(valid.cleanBase64, "/9j/4AAQSkZJRg==");
  assert.equal(valid.fileName, "floodscene.jpg");
  assert.equal(valid.sectorHint, "Lower Harbor");
  assert.equal(valid.safePreviewDataUrl, "");
  assert.deepEqual(valid.suppliedCoordinates, { lat: 37.7749, lng: -122.4194 });

  const validPreview = validateAssessmentInput({
    imageBase64: "iVBORw0KGgo=",
    mimeType: "image/png",
    previewDataUrl: "data:image/png;base64,iVBORw0KGgo=",
  });
  assert.equal(validPreview.safePreviewDataUrl, "data:image/png;base64,iVBORw0KGgo=");

  assert.throws(
    () =>
      validateAssessmentInput({
        imageBase64: "abc",
        mimeType: "image/gif",
      }),
    /Only JPG and PNG/
  );

  assert.throws(
    () =>
      validateAssessmentInput({
        imageBase64: "abc",
        mimeType: "image/png",
        suppliedCoordinates: { lat: 95, lng: -122.4 },
      }),
    /Invalid supplied coordinates/
  );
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

test("report generators escape HTML payloads and cover all 3 damage domains and 5 agents", () => {
  const sample = structuredClone(DEMO_INCIDENTS[0]);
  sample.title = 'Sector <script>alert("xss")</script> Surge';

  const html = buildHtmlDossier(sample);
  assert.equal(html.includes("<script>"), false);
  assert.equal(html.includes("&lt;script&gt;"), true);

  const md = buildMarkdownReport(sample);
  assert.match(md, /Flood Assessment/);
  assert.match(md, /Building Structural Assessment/);
  assert.match(md, /Road & Corridor Assessment/);
  assert.equal(sample.agents.length, 5);
  for (const ag of sample.agents) {
    assert.ok(md.includes(ag.name), `Markdown missing ${ag.name}`);
  }
});
