# Evidence format

How the verifier records independent evidence, receipts and signal links, so a reviewer can
reproduce each decision from public data.

## Claim evidence

Each `Claim` carries an `Evidence` block once resolved:

| Field | Meaning |
|---|---|
| `via` | `truth-source` (keyless public API) or `purchased` (Telegraph miner) |
| `sourceId` | truth-source id (e.g. `github-check-suites`) or the miner id |
| `url` | the source URL / signal link / explorer link that proves the answer |
| `ref` | commit / version / reference that pins the evidence against later re-runs |
| `detail` | human-readable result of the check |
| `capturedAt` | timestamp; a later re-run may change the outcome |

## Purchases and receipts

A settled Telegraph purchase is captured with:

- `receipt_hash` — identifies the delivered purchase (unique id, not the transaction).
- `signal_hash` — the signal link for the purchased answer.
- `tx_hash` — the on-chain transaction (empty for an escrow payment, which is billed in the
  next ledger block and carries `rail: "escrow"` + `epochId`).
- `miner_id`, `amount_usdc`, `network`/`chain_id`/`usdc_contract` from the paid 402 option.

## Ledger

The append-only `ledger.jsonl` (vendored `src/payments/ledger.ts`) is the durable evidence
store. Each attempt is a state machine:

```
reserved → quote_refused
         ↘ request_sent → delivered
                        ↘ failed_and_credited
                        ↘ failed_not_charged
                        ↘ unknown_needs_reconciliation
```

`request_sent` / `unknown_needs_reconciliation` require a person to reconcile before any
retry, preventing double-spend for the same task.

## Honesty rules

- Testnet only (Ethereum Sepolia test USDC); label every figure.
- Purchases from team miner `7314` are labelled self-funded, not independent demand.
- A receipt proves payment, not answer quality; a signal proves the answer, not its correctness.
