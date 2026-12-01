# Plan

Implementation order from `docs/HANDOVER.md` §6, tracked against the current state.

## 0. Scaffold + contract — DONE

- [x] Repo scaffold (`src/verify`, `src/payments`, `src/subjects`).
- [x] Vendor `payments/` from `telegraph-pr-agent` (`x402.ts`, `ledger.ts`, `config.ts`)
      with attribution headers; Repo A untouched.
- [x] `TaskVerification` contract (`src/verify/task.ts`).
- [x] One truth-source adapter (`src/verify/truth-source.ts`, GitHub check suites, keyless).
- [x] `decompose` / `evidence` / `verdict` deterministic core.
- [x] Tencent ADP/Hunyuan subject adapter (`src/subjects/tencent-adp.ts`).

## 1. Generalize the verifier — DONE

- [x] Port idempotency (`src/verify/purchase.ts`): the vendored `preflight`/`checkMayPay`
      state machine is keyed on **(task id + content hash + claim)**, replacing the PR/head-SHA
      key. A re-run of the same task+output reuses delivered purchases; a new claim is a new
      billable request.
- [x] Port budget guards: per-call `maxPricePerCallUsdc` + per-run `budgetCapUsdc` are enforced
      inside the vendored `IntelligenceClient`; `Purchaser` adds an optional UTC monthly cap
      (`monthToDateSpendUsdc`) checked against the fresh ledger before money moves.
- [x] Wire purchases to the vendored `IntelligenceClient`: `Purchaser.buy` captures each
      settled purchase as `extraIntelligence` + a `Receipt`. `verifyAgent` runs purchases
      serially so the ledger check sees the previous claim before the next buys. Gated behind
      explicit spend approval + pre-funded escrow (no purchase without a `Purchaser`).
- [x] Unstructured miner responses handled gracefully: no Zod on the answer; the verifier
      reads `answer` text (the vendored client stringifies non-string results).

## 2. Tencent subject + real tasks

- [ ] Fix the concrete Tencent ADP / Hunyuan output schema in `src/subjects/tencent-adp.ts`.
- [ ] Run 2–3 real tasks: supplier due-diligence, contract risk, investment memo.
- [ ] Capture receipts + signal links per task.

## 3. Prove the outcome moves

- [ ] At least one decision changed by the verifier, with receipts + signal links as evidence.

## 4. Package + demo

- [ ] Reusable capability docs + walkthrough video + live demo.
- [ ] Label testnet vs production explicitly.

## Non-goals (do not build)

- Frontend (unless it adds value).
- New payment rails (reuse x402/escrow).
- Production claims.
