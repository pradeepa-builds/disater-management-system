import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { createServer as createViteServer } from "vite";
import {
  FALLBACK_MODELS,
  PRIMARY_MODEL,
  formatErrorForClient,
  getAiClient,
  validateAssessmentInput,
} from "./src/server/geminiResilience.js";
import { runAssessmentPipeline } from "./src/server/assessmentPipeline.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 25;

export function createDisasterAiApp() {
  const app = express();
  const rateBuckets = new Map<string, number[]>();

  app.use(express.json({ limit: "25mb" }));

  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err instanceof SyntaxError && "body" in err) {
        res.status(400).json({ error: "Invalid JSON request body." });
        return;
      }
      next(err);
    }
  );

  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      hasApiKey: Boolean(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== "MY_GEMINI_API_KEY"
      ),
      primaryModel: PRIMARY_MODEL,
      fallbackModels: FALLBACK_MODELS,
    });
  });

  app.post("/api/assess-stream", async (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");

    let clientAborted = false;
    res.on("close", () => {
      if (!res.writableEnded) {
        clientAborted = true;
      }
    });

    const sendEvent = (event: string, payload: unknown) => {
      if (clientAborted || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const clientIp = req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    const recent = (rateBuckets.get(clientIp) || []).filter(
      (ts) => now - ts < RATE_WINDOW_MS
    );
    if (recent.length >= RATE_MAX_REQUESTS) {
      sendEvent("error", {
        message: "Too many assessment requests. Please wait briefly before retrying.",
      });
      res.end();
      return;
    }
    recent.push(now);
    rateBuckets.set(clientIp, recent);

    try {
      let validatedInput;
      try {
        validatedInput = validateAssessmentInput(req.body);
      } catch (validationErr) {
        sendEvent("error", {
          message:
            validationErr instanceof Error
              ? validationErr.message
              : "Invalid disaster assessment request payload.",
        });
        res.end();
        return;
      }

      const ai = getAiClient();
      const assessment = await runAssessmentPipeline(ai, validatedInput, {
        shouldAbort: () => clientAborted,
        bypassCache: Boolean((req.body as { bypassCache?: unknown })?.bypassCache),
        onAgentUpdate: (agent) => sendEvent("agent_update", agent),
      });

      if (!clientAborted) {
        sendEvent("complete", { assessment });
      }
      res.end();
    } catch (err) {
      if (!clientAborted) {
        console.error("Assessment pipeline error:", err);
        sendEvent("error", { message: formatErrorForClient(err) });
      }
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  return app;
}

async function startServer() {
  const app = createDisasterAiApp();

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

const isEntrypoint =
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isEntrypoint) {
  startServer();
}
