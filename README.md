# Telegraph Enterprise Verifier

Independent **enterprise-agent verifier** for Telegraph Hackathon Season II, use case **#3
(Tencent — Independent Enterprise Agent Verification)**. It assesses whether an agent built
on Tencent Cloud ADP or Hunyuan correctly and completely fulfilled its assigned task:
decompose its output into consequential claims, verify each claim against a keyless truth
source where one exists (else buy the answer through Telegraph), identify missing
information, and emit a verdict with receipts.

**Testnet only.** Ethereum Sepolia test USDC. Escrow must be pre-funded via `depositUSDC()`
before any purchase; without escrow every miner returns HTTP 402. This repo makes **no
purchases by default** — a `Purchaser` is only wired after explicit spend approval.

## Quickstart: install & use

### What you need

1. **Node 22.20+** (required by the x402 payment client).
2. **A Tencent Cloud account** with an ADP app: create the app → **Publish** (status
   运行中/Running) → **调用 (Call) → 调用信息** → copy the **AppKey**.
   (Mainland and international accounts both work — see `TENCENT_REGION`.)
3. **Optional, for paid verification:** a Telegraph testnet wallet with escrow pre-funded
   (test USDC from the faucet). Without it the verifier still runs — free truth sources only,
   and unverifiable claims come back as `needs-more-intelligence`.

### Install

```bash
git clone https://github.com/borodedamie/tencent-task-verifier.git
cd tencent-task-verifier
npm install && npm run build
cp .env.example .env    # then fill in at least TENCENT_ADP_APP_KEY
```

### Use

```bash
# 1. Full live run: calls your published ADP agent on three enterprise tasks
#    (supplier due-diligence, contract risk, investment memo), verifies every claim,
#    buys intelligence when free sources can't answer, prints verdicts + receipts.
TENCENT_PLATFORM=adp TASK_ID=demo node scripts/run-tencent.mjs

# 2. No-spend run: verify a saved agent output with free truth sources only.
SAMPLE_FILE=apple-adp-output.json node scripts/verify-sample.mjs

# 3. Library: put the verifier between your agent and your decision-maker.
```

```ts
import { verifyAgent } from "telegraph-enterprise-verifier";

const result = await verifyAgent({
  subject: "supplier-due-diligence",
  rawOutput: agentOutput, // raw Tencent ADP/Hunyuan JSON or markdown
  purchaser,              // omit for no spend
});
// result.verdict: "pass" | "fail" | "needs-more-intelligence"
// result.claims[].evidence: why each claim was confirmed or contradicted
// result.receipts: on-chain receipt + signal hash for every paid check
```

### What you get back

Per claim: `supported` / `contradicted` / `unknown` with a human-readable reason
(e.g. *"answer says employee_count is 164000 but the claim asserts 166000"*), plus an
overall verdict and a receipt for every paid check. Every purchase is appended to
`ledger.jsonl` (gitignored) keyed by task id + content hash, so a re-run never pays twice.

### Switching platform / region

| Env | Meaning |
| --- | --- |
| `TENCENT_PLATFORM=adp\|hunyuan` | which Tencent product to call (default `adp`) |
| `TENCENT_REGION=intl\|cn` | ADP endpoint: international vs mainland account |
| `TENCENT_HUNYUAN_MODEL` | Hunyuan MaaS service ID (must be a **Running** service) |

## Layout

```
src/
  verify/            # neutral verifier core
    task.ts          # TaskVerification contract
    decompose.ts     # task + output -> consequential claims
    truth-source.ts  # keyless public-API adapters (GitHub check suites, https sources)
    evidence.ts      # claim -> evidence (truth source OR purchased answer)
    judge.ts         # deterministic answer -> supported/contradicted/unknown (no LLM)
    purchase.ts      # idempotent, budget-guarded Telegraph purchases + receipts
    verdict.ts       # go/no-go + missing info
  payments/          # vendored from telegraph-pr-agent (attribution header in each file)
  subjects/
    tencent-adp.ts   # adapter for Tencent Cloud ADP / Hunyuan outputs (only ecosystem-specific code)
  tencent/
    client.ts        # live ADP chat (SSE) + Hunyuan chat clients
  index.ts           # verifyAgent() entry point
scripts/
  run-tencent.mjs    # live end-to-end demo across three enterprise tasks
  verify-sample.mjs  # no-spend verification of a saved agent output
  verify-live.mjs    # no-spend fixture + approved purchaser (escrow) loop
docs/
  HANDOVER.md        # source-of-truth handover note
  PLAN.md            # implementation order
  EVIDENCE.md        # receipt / signal evidence format
  WALKTHROUGH.md     # recorded-demo script
.env.example         # copy to .env; all keys + tunables documented
```

## How it works

1. `normalizeTencentAdpOutput` turns a raw Tencent agent result into `{ task, output, fields }`.
2. `decompose` turns each structured field into one `Claim` (deterministic, no LLM).
3. `resolveClaim` checks each claim against a keyless truth source; if none matches, it can
   buy an answer through Telegraph (only when an approved `Purchaser` is passed).
4. `decide` returns `pass` (all supported), `fail` (any contradicted), or
   `needs-more-intelligence` (any unknown).

```ts
import { verifyAgent, Purchaser, contentHash } from "telegraph-enterprise-verifier";

// No spend: truth sources only.
const result = await verifyAgent({
  subject: "supplier-due-diligence",
  rawOutput: { /* Tencent ADP/Hunyuan JSON */ },
});

// With spend (testnet, escrow pre-funded, explicit approval only):
const purchaser = new Purchaser({
  ledgerPath: "./ledger.jsonl",
  client, // vendored IntelligenceClient
  intent: "QUESTION_ANSWERING_GENERAL",
  key: { subject: "supplier-due-diligence", taskId: "acme-1", contentHash: contentHash(task, output) },
});
const paid = await verifyAgent({ subject: "supplier-due-diligence", rawOutput, purchaser });
// paid.extraIntelligence, paid.receipts, paid.verdict
```

## Develop

```bash
npm install
npm run typecheck
```

## Honesty rules

- Testnet only; no production claims.
- Purchases from team miner `7314` are labelled self-funded, not independent demand.
- Idempotency: no double-spend for the same (task id + content hash); see the vendored
  `ledger.ts` attempt state machine.
- A later CI/decision re-run can change an outcome after capture — record commit/timestamp.

## Non-goals

No frontend unless it adds value; no new payment rails (reuse x402/escrow); no production claims.
