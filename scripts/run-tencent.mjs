// Drive the verifier against a real Tencent agent (ADP or Hunyuan), programmatically.
//   TENCENT_PLATFORM=adp        (default) published ADP app via AppKey
//   TENCENT_PLATFORM=hunyuan    Hunyuan via API key
//   TENCENT_REGION=intl|cn      ADP deployment region (default intl)
//   TENCENT_ADP_CHAT_URL=…      full ADP endpoint override (beats region)
//   TENCENT_HUNYUAN_CHAT_URL=…  full Hunyuan endpoint override
//
// Captures each raw response into samples/raw-<id>.json, then runs verifyAgent. If
// TELEGRAPH_EVM_PRIVATE_KEY is present it also buys Telegraph intelligence to flip claims
// to supported/contradicted (testnet escrow); otherwise it is a no-spend pass.
// Reads keys from ./.env or the environment; never logs them.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { verifyAgent, Purchaser, contentHash } from "../dist/index.js";
import { IntelligenceClient } from "../dist/payments/x402.js";
import { callAdpChat, callHunyuanChat } from "../dist/tencent/client.js";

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

// The enterprise use cases from the brief. `prompt` is the assigned task; `subject` names
// the entity so the verifier can build answer-hiding verification questions.
const USE_CASES = [
  {
    id: "supplier-due-diligence",
    subject: "Apple Inc.",
    prompt:
      "Perform supplier due diligence on Apple Inc. before a $250k procurement decision. " +
      'Return a single JSON object with fields: "subject", "founded" (year), "headquarters" ' +
      '(city), "employees" (number), "revenue_usd" (number), and "source" (URLs backing each ' +
      'fact). For any fact you cannot confirm, write "Not found". Never guess.',
  },
  {
    id: "contract-risk",
    subject: "Master Services Agreement",
    prompt:
      "Review this contract for key risks: a 12-month Master Services Agreement with a 30-day " +
      "termination-for-convenience clause, uncapped liability, and auto-renewal. Do not ask " +
      "questions; answer directly. Return a JSON object with fields: \"subject\", \"risks\" " +
      "(top 3, each a single checkable statement), and \"source\". For anything you cannot " +
      "confirm, write \"Not found\". Never guess.",
  },
  {
    id: "investment-memo",
    subject: "Notion Labs Inc.",
    prompt:
      "Write an investment memo for a Series B investment in Notion, the real collaboration " +
      "and docs SaaS company. Do not ask questions; answer directly. Return a JSON object " +
      "with fields: \"subject\", \"founded\" (year), \"headquarters\" (city), \"valuation_usd\" " +
      "(latest known funding valuation), \"thesis\" (one sentence), and \"source\" (URLs). " +
      "For any fact you cannot confirm, write \"Not found\". Never guess.",
  },
];

const env = loadEnv();
const platform = (env.TENCENT_PLATFORM ?? "adp").toLowerCase();

const missing =
  platform === "hunyuan" ? "TENCENT_HUNYUAN_API_KEY" : "TENCENT_ADP_APP_KEY";
if (!env[missing]) {
  console.error(`Missing ${missing}. Publish the app and add the key to .env.`);
  process.exit(1);
}

const callTencent =
  platform === "hunyuan"
    ? (query) =>
        callHunyuanChat({
          apiKey: env.TENCENT_HUNYUAN_API_KEY,
          query,
          ...(env.TENCENT_HUNYUAN_CHAT_URL
            ? { chatUrl: env.TENCENT_HUNYUAN_CHAT_URL }
            : {}),
          ...(env.TENCENT_HUNYUAN_MODEL
            ? { model: env.TENCENT_HUNYUAN_MODEL }
            : {}),
        })
    : (query) =>
        callAdpChat({
          appKey: env.TENCENT_ADP_APP_KEY,
          query,
          region: env.TENCENT_REGION === "cn" ? "cn" : "intl",
          ...(env.TENCENT_ADP_CHAT_URL
            ? { chatUrl: env.TENCENT_ADP_CHAT_URL }
            : {}),
        });

// Optional live purchaser: active only when a valid testnet wallet key is present.
const privateKey = env.TELEGRAPH_EVM_PRIVATE_KEY ?? "";
const live = /^0x[0-9a-fA-F]{64}$/.test(privateKey);
let makePurchaser = null;
if (live) {
  const client = new IntelligenceClient({
    nodeUrl: env.TELEGRAPH_NODE_URL ?? "https://devnode.telegraphprotocol.com",
    evmPrivateKey: privateKey,
    chainId: Number(env.CHAIN_ID ?? 11155111),
    usdcAddress:
      env.USDC_ADDRESS ?? "0xcc194e1a843B658526D0D5C431f670028582Ae17",
    maxPricePerCallUsdc: Number(env.MAX_PRICE_PER_CALL_USDC ?? 0.1),
    budgetCapUsdc: Number(env.BUDGET_CAP_USDC ?? 2),
  });
  const ledgerPath = new URL("../ledger.jsonl", import.meta.url).pathname;
  const taskId = env.TASK_ID ?? "run-1";
  makePurchaser = (uc, answer) =>
    new Purchaser({
      ledgerPath,
      client,
      intent: env.INTENT_ID ?? "QUESTION_ANSWERING_GENERAL",
      key: {
        subject: uc.id,
        taskId: `${uc.id}-${taskId}`,
        contentHash: contentHash(uc.prompt, answer),
      },
      monthlyBudget: {
        capUsdc: 5,
        worstCaseUsdc: Number(env.MAX_PRICE_PER_CALL_USDC ?? 0.1),
      },
    });
}

const samplesDir = new URL("../samples", import.meta.url).pathname;
mkdirSync(samplesDir, { recursive: true });

for (const uc of USE_CASES) {
  console.log(`\n== ${uc.id} (${platform}${live ? ", live" : ", no-spend"}) ==`);
  const { text, raw } = await callTencent(uc.prompt);

  writeFileSync(
    `${samplesDir}/raw-${uc.id}.json`,
    JSON.stringify(raw, null, 2),
    "utf8",
  );

  const rawOutput = { task: uc.prompt, answer: text };
  const result = live
    ? await verifyAgent({
        subject: uc.subject,
        task: uc.prompt,
        rawOutput,
        purchaser: makePurchaser(uc, text),
      })
    : await verifyAgent({ subject: uc.subject, task: uc.prompt, rawOutput });

  console.log(
    JSON.stringify(
      {
        verdict: result.verdict,
        claims: result.claims.map((c) => ({
          aspect: c.aspect,
          status: c.status,
          ...(c.evidence ? { evidence: c.evidence.detail } : {}),
        })),
        ...(live
          ? {
              extraIntelligence: result.extraIntelligence.map((p) => ({
                minerName: p.minerName,
                amountUsdc: p.amountUsdc,
                answer: p.answer.slice(0, 120),
              })),
            }
          : {}),
      },
      null,
      2,
    ),
  );
  console.log(`raw -> samples/raw-${uc.id}.json`);
}
