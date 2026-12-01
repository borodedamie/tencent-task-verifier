// Read-only demo: feed a saved Tencent ADP/Hunyuan output through the verifier.
// No purchaser, so no spend — claims a truth source cannot settle stay "unknown".
// Usage: npm run build && node scripts/verify-sample.mjs
import { readFileSync } from "node:fs";
import { verifyAgent } from "../dist/index.js";

const sampleFile = process.env.SAMPLE_FILE ?? "supplier-due-diligence.json";
const raw = JSON.parse(
  readFileSync(new URL(`../samples/${sampleFile}`, import.meta.url), "utf8"),
);

const result = await verifyAgent({ subject: "supplier-due-diligence", rawOutput: raw });

console.log(
  JSON.stringify(
    {
      task: result.task,
      verdict: result.verdict,
      missingInfo: result.missingInfo,
      receipts: result.receipts.length,
      extraIntelligence: result.extraIntelligence.length,
      claims: result.claims.map((c) => ({
        id: c.id,
        kind: c.kind,
        status: c.status,
        text: c.text,
      })),
    },
    null,
    2,
  ),
);
