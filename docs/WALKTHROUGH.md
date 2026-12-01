# Demo Walkthrough — Tencent Enterprise Agent Verifier

A script for the recorded demo. Read the bold lines to camera; the rest is what you do.
Total runtime: ~4 minutes. Everything is live on testnet — no mock data.

## 0. The one-sentence pitch (10s)

> "Enterprises run Tencent ADP agents to do real work — supplier checks, contract reviews,
> investment memos. Nobody independently verifies whether the agent actually got it right.
> We built that verifier, and we show it catching real mistakes, live."

## 1. The problem (30s)

Show a Tencent ADP agent answer (the Apple due-diligence JSON in `samples/`).

> "This is a real Tencent agent answering a supplier due-diligence task. It looks confident
> and complete. But is it *right*? A human can't re-check every number, and the agent itself
> is not a reliable judge of its own output. So we built an independent verifier."

## 2. The loop (45s)

Show the pipeline diagram (or just narrate the five stages).

> "Our verifier takes the agent's output and runs five steps.
> One — it normalizes the Tencent output into structured fields.
> Two — it breaks those into individual consequential claims — each a separate, checkable fact.
> Three — for each claim it first tries a free, keyless public source.
> Four — where free sources can't reach, it buys independent intelligence over Telegraph —
> real miners, paid from testnet escrow.
> Five — a deterministic judge, no LLM, maps each answer to supported, contradicted, or unknown,
> and decides pass, fail, or needs-more-intelligence."

## 3. The money shot — it catches a real error (60s)

Run live:

```bash
TENCENT_PLATFORM=adp TASK_ID=demo-1 node scripts/run-tencent.mjs
```

Let the supplier-due-diligence verdict print, then point at the contradicted claims.

> "Watch the supplier check. The agent claimed Apple has 166,000 employees and $416 billion
> revenue. Our verifier bought that from independent miners — and one returned 164,000
> employees, another returned $478 billion from the latest filing. So those claims are
> contradicted, and the whole task fails. That's the value: the agent stated plausible numbers
> and our tool proved them wrong, with receipts."

Then show the investment memo (Notion) verdict — the founding-year contradiction:

> "Same here — the agent said Notion was founded in 2013, an independent source says 2016.
> The verifier doesn't guess; it flags the disagreement and shows you both sides."

## 4. The honesty — it says 'needs more' instead of faking (40s)

Point at a `needs-more-intelligence` verdict (contract-risk on a run where the miner gave a
general legal assessment).

> "Just as important: when the evidence is genuinely inconclusive, the verifier says
> needs-more-intelligence instead of rubber-stamping. It never invents a verdict. And when the
> agent itself couldn't find a fact and wrote 'Not found', we don't waste money trying to verify
> a claim that was never made. That discipline is what makes the tool trustworthy."

## 5. The receipts (30s)

Open `ledger.jsonl` and scroll one settled row.

> "Every paid check is logged: which miner answered, the amount, and a receipt hash and signal
> hash on-chain. Anyone can re-run this and reproduce every verdict from public data. It's
> idempotent — the same task never pays twice."

## 6. Close (20s)

> "One reusable verifier, two Tencent ecosystems, several enterprise tasks, real independent
> intelligence, and a receipt for every decision. That's the Tencent Enterprise Agent Verifier."

## Honest caveats to have ready

- **Testnet only.** Sepolia escrow, test USDC. No real money moves.
- **The agent is non-deterministic.** The same task can return real data or "Not found" run to
  run depending on whether its web-search tool works. The verifier handles both correctly —
  that inconsistency is itself a reason to verify.
- **The judge is deterministic, not an LLM.** It confirms a value when an independent answer
  states it, contradicts when an answer gives a *different* value for the same field, and stays
  unknown otherwise. It will never over-claim.
- **Hunyuan** is provisioned but its inference service is stopped on an unfunded account; ADP is
  the fully working primary path.
