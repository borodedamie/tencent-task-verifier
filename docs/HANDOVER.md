# Handover — Telegraph Hackathon #3: Tencent — Independent Enterprise Agent Verification

## 1. Objective

Build a **new, standalone repo** that generalizes an existing *code-verification* capability
into an **independent enterprise-agent verifier**, targeting Tencent. The new repo must
**reuse** two existing repos — it must not rewrite them. Target: working demo by **1 Dec**.

## 2. Background

- **Event:** Telegraph Hackathon Season II, use case **#3 (Tencent — Independent Enterprise
  Agent Verification)** — a priority ecosystem.
- **Brief:** Independently assess whether an agent (built on Tencent Cloud ADP or Hunyuan)
  correctly and completely fulfilled its assigned task; verify consequential claims; identify
  missing information; obtain additional intelligence through Telegraph.
- **Evaluation bar:** working functionality, real Telegraph intelligence consumption with
  receipts, independent evidence + measurable results, clear commercial purpose,
  repo + walkthrough + live demo, explicit testnet vs production labelling.

## 3. Existing assets to reuse (read these first)

### Repo A — `telegraph-pr-agent` (github.com/borodedamie/telegraph-pr-agent)

A working GitHub Action that buys intelligence from Telegraph miners and verifies claims.

| File | Reuse for |
|---|---|
| `bot/src/x402.ts` | Telegraph client: provider list, x402 payment, receipt capture |
| `bot/src/ledger.ts` | append-only `ledger.jsonl` — the hackathon evidence format |
| `bot/src/trigger.ts` + `bot/src/action.ts` | the `trigger → buy → verify → flag missing → verdict` loop |
| `bot/src/config.ts` | provenance validation + budget caps pattern |
| `web/` | dashboard reading `ledger.jsonl` (optional, don't rebuild a UI) |
| `docs/SPEC.md` | source of truth for the full flow |

⚠️ This is a bundled Action (`bot/dist/index.cjs`); the payment/ledger logic is **not** a
reusable npm package. Vendor-copy the needed modules into this repo under `src/payments/`
(with attribution), kept isolated — do not modify Repo A.

### Repo B — `telegraph-code-patch-verify` (github.com/borodedamie/telegraph-code-patch-verify)

A `judgment`-class evaluator (`CODE_PATCH_VERIFY` intent) that independently scores "did this
patch/build/tests pass?" Reuse it as a **remote service**, not by porting code.

| Asset | Reuse for |
|---|---|
| Deployed evaluator (`wasmRunnableUrl`: HF Gradio `/gradio_api/score`, `wasmUrl`) | the scoring primitive — call it, don't reimplement |
| `truth_sources/` (GitHub check suites, GitLab pipeline, Codeberg status) | the "keyless public API" pattern for independent claim verification |
| `benchmark/` | how to score a verifier against known outcomes |
| LoRA reward-model concept (92% pairwise accuracy) | the reference for the scoring approach |

## 4. New repo structure

```
src/
  verify/
    task.ts         # TaskVerification contract
    decompose.ts    # task + output → consequential claims
    evidence.ts     # claim → evidence (truth source OR purchased answer)
    verdict.ts      # go/no-go + missing info + extra intelligence
  payments/         # vendored x402 + ledger from Repo A (attribution header)
  subjects/
    tencent-adp.ts  # adapter for Tencent Cloud ADP / Hunyuan agent outputs
  index.ts
README.md
docs/PLAN.md, docs/EVIDENCE.md
```

## 5. Core design

```ts
type TaskVerification = {
  task: string;
  output: string;           // the agent's result being verified
  claims: Claim[];          // decomposed consequential claims
  verdict: "pass" | "fail" | "needs-more-intelligence";
  missingInfo: string[];
  extraIntelligence: Purchase[];
  receipts: Receipt[];
};
```

- Decompose agent output into **consequential claims**.
- Verify each claim via a **keyless truth source** where one exists, else **buy an answer**
  through Telegraph.
- Where evidence is missing, **purchase additional intelligence**.
- Emit a **verdict + receipts**. Only the **subject adapter** is ecosystem-specific; the
  verifier core stays neutral.

## 6. Implementation order

0. Scaffold repo; vendor `payments/` from Repo A; define `TaskVerification` + one truth-source adapter.
1. Generalize the verifier (decompose → evidence → verdict); port idempotency + budget guards.
2. Wire Tencent ADP/Hunyuan as subject; run 2–3 real tasks (supplier due-diligence, contract risk, investment memo).
3. Prove the outcome **moves**: at least one decision changed by the verifier; capture receipts + signal links.
4. Package as a reusable capability + walkthrough video + live demo; label testnet vs production.

## 7. Constraints & honesty rules

- **Testnet only** — Ethereum Sepolia test USDC.
- Escrow **must be pre-funded** via `depositUSDC()`; per-request settlement no longer works
  (dropped ~20 Nov). Without escrow, all miners return HTTP 402.
- Idempotency: no double-spend for the same **(task id + content hash)**.
- Related-party disclosure: buying from team miner `7314` must be labelled self-funded, not
  independent demand.
- **Do not modify the two existing repos** unless a change is strictly required and additive
  (e.g. exposing a build artifact). Consume them as-is.

## 8. Known gotchas (from prior work)

- Generic QA miners don't return structured `{"findings":[...]}` → Zod failures; only miner
  `7314` does. Set a preferred miner and handle unstructured responses gracefully.
- Keyless truth sources are rate-limited (GitHub ~60/hr/IP; GitLab also).
- A later CI/decision re-run can change an outcome after capture — record commit/timestamp.
- Budget caps must be enforced against the live 402 quote **before** each purchase.

## 9. Non-goals

- No frontend unless it genuinely adds value (the Repo A `web/` pattern is enough).
- No new payment rails — reuse x402/escrow.
- No production claims — it's testnet.
