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

## Layout

```
src/
  verify/            # neutral verifier core
    task.ts          # TaskVerification contract
    decompose.ts     # task + output -> consequential claims
    truth-source.ts  # keyless public-API adapters (first: GitHub check suites)
    evidence.ts      # claim -> evidence (truth source OR purchased answer)
    verdict.ts       # go/no-go + missing info
  payments/          # vendored from telegraph-pr-agent (attribution header in each file)
  subjects/
    tencent-adp.ts   # adapter for Tencent Cloud ADP / Hunyuan outputs (only ecosystem-specific code)
  index.ts           # verifyAgent() entry point
docs/
  HANDOVER.md        # source-of-truth handover note
  PLAN.md            # implementation order
  EVIDENCE.md        # receipt / signal evidence format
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
