// Rebuild the live verification reports for the deployed web UI, with NO new spend.
// For each captured raw ADP response (samples/raw-<id>.json): re-extract the agent answer,
// re-decompose the claims, then replay each claim's ALREADY-PAID Telegraph answer from
// ledger.jsonl through the same deterministic judge. Claims that were resolved by keyless
// truth sources are re-checked live (free). Output: web/data/reports.json.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { decompose } from "../dist/verify/decompose.js";
import { resolveClaim } from "../dist/verify/evidence.js";
import { judgeClaim } from "../dist/verify/judge.js";
import { decide } from "../dist/verify/verdict.js";
import { normalizeTencentAdpOutput } from "../dist/subjects/tencent-adp.js";
import { extractAnswerText } from "../dist/tencent/client.js";

const USE_CASES = [
  { id: "supplier-due-diligence", subject: "Apple Inc." },
  { id: "contract-risk", subject: "Master Services Agreement" },
  { id: "investment-memo", subject: "Notion Labs Inc." },
];

const rows = readFileSync(new URL("../ledger.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return null;
    }
  })
  .filter(Boolean);

const purchases = rows.filter((r) => !r.kind && r.status === "settled");
const delivered = rows.filter((r) => r.kind === "attempt" && r.state === "delivered");
const byAssessment = new Map(purchases.map((p) => [p.assessmentId, p]));

// Latest paid answer for one (subject, claim id): attempt rows carry the step key
// "verify:<taskId>:<claimId>"; join them to settled purchases via assessmentId.
function latestPurchase(subject, claimId) {
  let best = null;
  for (const a of delivered) {
    if (a.repo !== subject) continue;
    if (!String(a.step ?? "").endsWith(`:${claimId}`)) continue;
    const p = byAssessment.get(a.assessmentId);
    if (!p) continue;
    if (!best || new Date(p.timestamp) > new Date(best.timestamp)) best = p;
  }
  return best;
}

const reports = [];
for (const uc of USE_CASES) {
  const raw = JSON.parse(
    readFileSync(new URL(`../samples/raw-${uc.id}.json`, import.meta.url), "utf8"),
  );
  const answer = extractAnswerText(raw.events ?? []);
  const task = raw?.body?.Contents?.[0]?.Text ?? "";
  const normalized = normalizeTencentAdpOutput({ task, answer });
  const claims = decompose({
    subject: uc.subject,
    task,
    fields: normalized.fields,
    output: normalized.output,
  });

  const resolved = [];
  for (const claim of claims) {
    const paid = latestPurchase(uc.id, claim.id);
    if (paid) {
      const judgement = judgeClaim(claim, paid.answer);
      claim.status = judgement.status;
      claim.evidence = {
        via: "purchased",
        sourceId: paid.minerId,
        url: paid.explorerBaseUrl && paid.receiptHash
          ? `${paid.explorerBaseUrl}/receipt/${paid.receiptHash}`
          : paid.receiptHash,
        ref: paid.receiptHash,
        detail: `${judgement.detail} [miner ${paid.minerName} #${paid.minerId}, ${paid.amountUsdc} USDC]`,
        capturedAt: paid.timestamp,
      };
      resolved.push(claim);
    } else {
      resolved.push(await resolveClaim(claim)); // keyless only; never buys
    }
  }

  const { verdict, missingInfo } = decide(resolved);
  const receipts = resolved
    .filter((c) => c.evidence?.via === "purchased")
    .map((c) => ({
      minerId: c.evidence.sourceId,
      receiptHash: c.evidence.ref,
      amountUsdc: Number(String(c.evidence.detail).match(/([\d.]+) USDC/)?.[1] ?? 0),
      capturedAt: c.evidence.capturedAt,
    }));

  reports.push({
    id: uc.id,
    subject: uc.subject,
    task,
    output: normalized.output,
    claims: resolved,
    verdict,
    missingInfo,
    receipts,
  });
}

const totals = {
  purchases: purchases.length,
  usdc: Number(purchases.reduce((s, p) => s + (p.amountUsdc || 0), 0).toFixed(4)),
  miners: new Set(purchases.map((p) => p.minerId)).size,
};

const data = {
  generatedAt: new Date().toISOString(),
  note: "Verdicts replayed from ledger.jsonl recorded answers through the same deterministic judge; deploying this app spends nothing.",
  network: "Ethereum Sepolia testnet (chain 11155111), Telegraph escrow rail",
  node: "https://devnode.telegraphprotocol.com",
  totals,
  reports,
};

const outDir = new URL("../web/data", import.meta.url).pathname;
mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/reports.json`, JSON.stringify(data, null, 2), "utf8");
console.log(
  `reports -> web/data/reports.json`,
  reports.map((r) => `${r.id}: ${r.verdict}`).join(" | "),
  "| totals:",
  JSON.stringify(totals),
);
