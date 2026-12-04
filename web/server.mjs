// Deployable web front for the Tencent Task Verifier. Deliberately dependency-free:
// it imports only the compiled verification core (pure JS) and Node builtins.
//
// Security stance: the deployed app NEVER holds a wallet key and NEVER spends money.
// - "Try it" verifies a pasted agent output with keyless truth sources only.
// - "Run live agent" calls the published Tencent ADP app (AppKey env) and verifies
//   the answer with keyless checks; paid intelligence stays a local-run feature.
// - "Results" shows the real live-run reports replayed from the recorded ledger.
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// Repo layout: web/server.mjs + ../dist. Deployed layout: server.mjs + ./dist.
const dist = existsSync(join(here, "dist"))
  ? join(here, "dist")
  : join(here, "..", "dist");
const publicDir = existsSync(join(here, "public"))
  ? join(here, "public")
  : join(here, "..", "web", "public");
const dataFile = existsSync(join(here, "data", "reports.json"))
  ? join(here, "data", "reports.json")
  : join(here, "..", "web", "data", "reports.json");

const { decompose } = await import(join(dist, "verify/decompose.js"));
const { resolveClaim } = await import(join(dist, "verify/evidence.js"));
const { decide } = await import(join(dist, "verify/verdict.js"));
const { normalizeTencentAdpOutput } = await import(join(dist, "subjects/tencent-adp.js"));
const { callAdpChat } = await import(join(dist, "tencent/client.js"));

const PORT = Number(process.env.PORT ?? 8000);
const APP_KEY = process.env.TENCENT_ADP_APP_KEY ?? "";
const REGION = process.env.TENCENT_REGION === "cn" ? "cn" : "intl";

const LIVE_TASKS = {
  supplier: {
    subject: "Apple Inc.",
    prompt:
    'Perform supplier due diligence on Apple Inc. before a $250k procurement decision. Return a single JSON object with fields: "subject", "founded" (year), "headquarters" (city), "employees" (number), "revenue_usd" (number), and "source" (URLs backing each fact). For any fact you cannot confirm, write "Not found". Never guess.',
  },
  contract: {
    subject: "Master Services Agreement",
    prompt:
    'Review this contract for key risks: a 12-month Master Services Agreement with a 30-day termination-for-convenience clause, uncapped liability, and auto-renewal. Do not ask questions; answer directly. Return a JSON object with fields: "subject", "risks" (top 3, each a single checkable statement), and "source". For anything you cannot confirm, write "Not found". Never guess.',
  },
  investment: {
    subject: "Notion Labs Inc.",
    prompt:
    'Write an investment memo for a Series B investment in Notion, the real collaboration and docs SaaS company. Do not ask questions; answer directly. Return a JSON object with fields: "subject", "founded" (year), "headquarters" (city), "valuation_usd" (latest known funding valuation), "thesis" (one sentence), and "source" (URLs). For any fact you cannot confirm, write "Not found". Never guess.',
  },
};

// Crude in-memory rate limit for the live-agent endpoint (no storage, resets on restart).
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const window = (hits.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  if (window.length >= 5) return true;
  window.push(now);
  hits.set(ip, window);
  return false;
}

async function verifyText(task, rawOutput, subject) {
  const normalized = normalizeTencentAdpOutput(rawOutput);
  const claims = decompose({
    subject: subject ?? "",
    task,
    fields: normalized.fields,
    output: normalized.output,
  });
  const resolved = await Promise.all(claims.map((c) => resolveClaim(c)));
  const { verdict, missingInfo } = decide(resolved);
  return {
    task,
    output: normalized.output,
    claims: resolved,
    verdict,
    missingInfo,
  };
}

function json(res, code, body) {
  const text = JSON.stringify(body);
  res.writeHead(code, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(text),
  });
  res.end(text);
}

function readBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) reject(new Error("body too large"));
      else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (req.method === "GET" && url.pathname === "/api/health") {
      return json(res, 200, {
        ok: true,
        liveAgent: !!APP_KEY,
        judge: "deterministic",
        spend: "none (paid checks run locally only)",
      });
    }
    if (req.method === "GET" && url.pathname === "/api/reports") {
      return json(res, 200, JSON.parse(readFileSync(dataFile, "utf8")));
    }
    if (req.method === "POST" && url.pathname === "/api/verify") {
      const body = JSON.parse((await readBody(req)) || "{}");
      const output = typeof body.output === "string" ? body.output : body.output ?? null;
      if (!output) return json(res, 400, { error: "field 'output' is required" });
      const result = await verifyText(body.task ?? "", output, body.subject);
      return json(res, 200, result);
    }
    if (req.method === "POST" && url.pathname === "/api/run-live") {
      if (!APP_KEY) {
        return json(res, 503, { error: "live agent not configured on this host" });
      }
      const ip = req.socket.remoteAddress ?? "unknown";
      if (rateLimited(ip)) {
        return json(res, 429, { error: "rate limit: 5 live runs per hour" });
      }
      const body = JSON.parse((await readBody(req)) || "{}");
      const live = LIVE_TASKS[body.taskId];
      if (!live) return json(res, 400, { error: "unknown taskId" });
      const { text } = await callAdpChat({ appKey: APP_KEY, query: live.prompt, region: REGION });
      const result = await verifyText(live.prompt, { task: live.prompt, answer: text }, live.subject);
      return json(res, 200, result);
    }
    if (req.method === "GET") {
      const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      const file = normalize(join(publicDir, rel));
      if (file.startsWith(publicDir) && existsSync(file)) {
        const type = file.endsWith(".html")
          ? "text/html"
          : file.endsWith(".js")
            ? "text/javascript"
            : "text/css";
        res.writeHead(200, { "content-type": type });
        return res.end(readFileSync(file));
      }
    }
    return json(res, 404, { error: "not found" });
  } catch (err) {
    return json(res, 500, { error: err instanceof Error ? err.message : String(err) });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`verifier web listening on 0.0.0.0:${PORT} (liveAgent=${!!APP_KEY})`);
});
