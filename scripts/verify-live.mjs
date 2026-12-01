// Live purchase demo: buy Telegraph answers for claims a keyless truth source cannot settle.
// Testnet only — Ethereum Sepolia test USDC, paid from pre-funded escrow.
// Reads TELEGRAPH_EVM_PRIVATE_KEY from ./.env or the environment; never logs it.
// Usage: npm run build && node scripts/verify-live.mjs
import { readFileSync } from "node:fs";
import { verifyAgent, Purchaser, contentHash } from "../dist/index.js";
import { IntelligenceClient } from "../dist/payments/x402.js";

function loadEnv() {
  const env = { ...process.env };
  try {
    const text = readFileSync(new URL("../.env", import.meta.url), "utf8");
    for (const line of text.split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && m[1] && !(m[1] in env)) {
        env[m[1]] = m[2].replace(/^["']|["']$/g, "");
      }
    }
  } catch {
    // no .env; rely on process.env
  }
  return env;
}

const env = loadEnv();
const privateKey = env.TELEGRAPH_EVM_PRIVATE_KEY ?? "";
if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
  console.error("TELEGRAPH_EVM_PRIVATE_KEY is missing or invalid (0x + 64 hex chars)");
  process.exit(1);
}

const nodeUrl = env.TELEGRAPH_NODE_URL ?? "https://devnode.telegraphprotocol.com";
const chainId = Number(env.CHAIN_ID ?? 11155111);
const usdcAddress =
  env.USDC_ADDRESS ?? "0xcc194e1a843B658526D0D5C431f670028582Ae17";
const intent = env.INTENT_ID ?? "QUESTION_ANSWERING_GENERAL";
const maxPrice = Number(env.MAX_PRICE_PER_CALL_USDC ?? 0.1);
const budget = Number(env.BUDGET_CAP_USDC ?? 2);
// Routed ask: the node picks the miner + endpoint for each query (see IntelligenceClient.buyRouted).

const sampleFile = env.SAMPLE_FILE ?? "supplier-due-diligence.json";
const raw = JSON.parse(
  readFileSync(new URL(`../samples/${sampleFile}`, import.meta.url), "utf8"),
);
const task = typeof raw.task === "string" ? raw.task : "supplier-due-diligence";
const output = JSON.stringify(raw);

const client = new IntelligenceClient({
  nodeUrl,
  evmPrivateKey: privateKey,
  chainId,
  usdcAddress,
  maxPricePerCallUsdc: maxPrice,
  budgetCapUsdc: budget,
});

const ledgerPath = new URL("../ledger.jsonl", import.meta.url).pathname;
const purchaser = new Purchaser({
  ledgerPath,
  client,
  intent,
  key: {
    subject: "supplier-due-diligence",
    taskId: env.TASK_ID ?? "northwind-2",
    contentHash: contentHash(task, output),
  },
  monthlyBudget: { capUsdc: 5, worstCaseUsdc: maxPrice },
});

console.log("Verifying with live purchases (testnet, escrow)…");
const result = await verifyAgent({
  subject: "supplier-due-diligence",
  rawOutput: raw,
  purchaser,
});

console.log(
  JSON.stringify(
    {
      task: result.task,
      verdict: result.verdict,
      claims: result.claims.map((c) => ({
        id: c.id,
        status: c.status,
        evidence: c.evidence
          ? {
              via: c.evidence.via,
              sourceId: c.evidence.sourceId,
              url: c.evidence.url,
              detail: String(c.evidence.detail).slice(0, 300),
            }
          : undefined,
      })),
      extraIntelligence: result.extraIntelligence.map((p) => ({
        minerId: p.minerId,
        minerName: p.minerName,
        amountUsdc: p.amountUsdc,
        receiptHash: p.receiptHash,
        signalHash: p.signalHash,
        txHash: p.txHash,
        rail: p.rail ?? "exact",
        selectedBy: p.selectedBy,
        answer: p.answer.slice(0, 200),
      })),
      receipts: result.receipts,
    },
    null,
    2,
  ),
);
console.log(`Ledger: ${ledgerPath}`);
