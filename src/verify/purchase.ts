import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  appendLedgerRow,
  checkMayPay,
  monthToDateSpendUsdc,
  preflight,
  AttemptConflictError,
  type AttemptKey,
  type AttemptRow,
  type LedgerEntry,
  type LedgerRow,
} from "../payments/ledger.js";
import {
  IntelligenceClient,
  type OnAttempt,
  type Purchase as TelegraphPurchase,
} from "../payments/x402.js";
import type { Claim, Purchase, Receipt } from "./task.js";
import type { PurchaseResolution } from "./evidence.js";
import { judgeClaim } from "./judge.js";

/** Stable identity for one verification task: same task + same content never buys twice. */
export interface VerifyKey {
  subject: string;
  taskId: string;
  /** sha256 of the task and normalized agent output. */
  contentHash: string;
}

export function contentHash(task: string, output: string): string {
  return createHash("sha256").update(JSON.stringify([task, output])).digest("hex");
}

// The vendored attempt key is PR-shaped (repo/headSha/step); the verifier maps it onto the
// enterprise identity. `step` carries the claim so each claim is a distinct billable request,
// while `headSha = contentHash` keeps a re-run of the same task+output idempotent.
function attemptKeyFor(key: VerifyKey, claimId: string): AttemptKey {
  return {
    repo: key.subject,
    headSha: key.contentHash,
    step: `verify:${key.taskId}:${claimId}`,
    assessmentId: createHash("sha256")
      .update(JSON.stringify([key.subject, key.taskId, key.contentHash, claimId]))
      .digest("hex"),
  };
}

export interface PurchaserOptions {
  ledgerPath: string;
  client: Pick<IntelligenceClient, "buyRouted">;
  intent: string;
  key: VerifyKey;
  /** Optional UTC calendar-month cap across tasks; off when absent. */
  monthlyBudget?: { capUsdc: number; worstCaseUsdc: number };
}

/**
 * Wraps the vendored IntelligenceClient with idempotency (task id + content hash + claim) and
 * a monthly budget guard, and captures each settled purchase as extra intelligence + a receipt.
 * Purchases are run serially by the caller: the ledger check must see the previous claim's
 * recorded purchase before the next one buys, or the same task could double-spend.
 */
export class Purchaser {
  readonly extraIntelligence: Purchase[] = [];
  readonly receipts: Receipt[] = [];

  private readonly options: PurchaserOptions;
  /** One question, one purchase: claims sharing a verification question reuse the answer. */
  private readonly answerByQuery = new Map<string, TelegraphPurchase>();

  constructor(options: PurchaserOptions) {
    this.options = options;
  }

  private readLedger(): string {
    return existsSync(this.options.ledgerPath)
      ? readFileSync(this.options.ledgerPath, "utf8")
      : "";
  }

  private appendRow(row: LedgerEntry): void {
    mkdirSync(dirname(this.options.ledgerPath), { recursive: true });
    writeFileSync(
      this.options.ledgerPath,
      appendLedgerRow(this.readLedger(), row),
      "utf8",
    );
  }

  /** A claim that could not be settled stays "unknown" (verdict: needs-more-intelligence). */
  private unresolved(detail: string): PurchaseResolution {
    return { status: "unknown", sourceId: "", url: "", ref: "", detail };
  }

  async buy(claim: Claim): Promise<PurchaseResolution> {
    const { client, intent, key } = this.options;
    const query = claim.verificationQuery || claim.text;

    // Several claims can share one neutral question (e.g. each asserted risk of the same
    // contract). The first pays; the rest judge their own expected value against the same
    // delivered answer, so the run never buys the same intelligence twice.
    const shared = this.answerByQuery.get(query);
    if (shared) {
      const judgement = judgeClaim(claim, shared.answer);
      return {
        status: judgement.status,
        sourceId: shared.minerId,
        url: evidenceUrl(shared),
        ref: shared.receiptHash,
        detail: `${judgement.detail} (answer reused in-run: this exact question was already purchased)`,
      };
    }

    const attemptKey = attemptKeyFor(key, claim.id);

    const check = preflight(this.readLedger(), attemptKey);
    if (check.action !== "buy") {
      return check.action === "halt"
        ? this.unresolved(`payment outcome unknown: ${check.reason}`)
        : this.reuseResolution(attemptKey, claim);
    }

    const attempt = check.nextAttempt;
    const attemptId = `${attemptKey.assessmentId}:${attempt}`;

    const onAttempt: OnAttempt = async (event) => {
      if (event.state === "reserved") {
        // Re-check idempotency and the monthly budget on the fresh ledger before money moves.
        const now = preflight(this.readLedger(), attemptKey);
        if (now.action !== "buy") throw new AttemptConflictError(now.reason);
        if (this.options.monthlyBudget) {
          const { capUsdc, worstCaseUsdc } = this.options.monthlyBudget;
          const spent = monthToDateSpendUsdc(this.readLedger(), new Date(), worstCaseUsdc);
          if (spent + worstCaseUsdc > capUsdc) {
            throw new AttemptConflictError(
              `monthly budget: ${spent} USDC spent this month + up to ${worstCaseUsdc} USDC for this call exceeds ${capUsdc}`,
            );
          }
        }
      } else if (event.state === "request_sent") {
        checkMayPay(this.readLedger(), attemptKey, attemptId);
      }
      const row: AttemptRow = {
        ...attemptKey,
        kind: "attempt",
        attemptId,
        attempt,
        state: event.state,
        minerId: event.minerId,
        timestamp: new Date().toISOString(),
        ...(event.quotedAmountUsdc !== undefined
          ? { quotedAmountUsdc: event.quotedAmountUsdc }
          : {}),
        ...(event.reason ? { reason: event.reason } : {}),
      };
      this.appendRow(row);
    };

    let paid: TelegraphPurchase;
    try {
      paid = await client.buyRouted(intent, query, onAttempt);
    } catch (err) {
      return this.unresolved(err instanceof Error ? err.message : String(err));
    }

    const delivered: AttemptRow = {
      ...attemptKey,
      kind: "attempt",
      attemptId,
      attempt,
      state: "delivered",
      minerId: paid.minerId,
      receiptHash: paid.receiptHash,
      timestamp: new Date().toISOString(),
    };
    this.appendRow(delivered);
    this.recordPurchase(paid, attemptKey, attemptId);
    this.answerByQuery.set(query, paid);

    const judgement = judgeClaim(claim, paid.answer);
    return {
      status: judgement.status,
      sourceId: paid.minerId,
      url: evidenceUrl(paid),
      ref: paid.receiptHash,
      detail: judgement.detail,
    };
  }

  private recordPurchase(
    paid: TelegraphPurchase,
    attemptKey: AttemptKey,
    attemptId: string,
  ): void {
    this.extraIntelligence.push(toPurchase(paid));
    this.receipts.push(toReceipt(paid));

    const row: LedgerRow = {
      repo: this.options.key.subject,
      headSha: this.options.key.contentHash,
      assessmentId: attemptKey.assessmentId!,
      intent: paid.intent,
      minerId: paid.minerId,
      minerName: paid.minerName,
      minerRank: paid.minerRank,
      minerScore: paid.minerScore,
      amountUsdc: paid.amountUsdc,
      txHash: paid.txHash,
      receiptHash: paid.receiptHash,
      signalHash: paid.signalHash,
      answer: paid.answer,
      timestamp: new Date().toISOString(),
      status: paid.status,
      selectedBy: paid.selectedBy,
      attemptId,
      network: paid.network,
      chainId: paid.chainId,
      usdcContract: paid.usdcContract,
      explorerBaseUrl: paid.explorerBaseUrl,
      resultStatus: "unchecked",
      ...(paid.rail ? { rail: paid.rail } : {}),
      ...(paid.epochId !== undefined ? { epochId: paid.epochId } : {}),
    };
    this.appendRow(row);
  }

  private reuseResolution(attemptKey: AttemptKey, claim: Claim): PurchaseResolution {
    for (const row of parseLedger(this.readLedger())) {
      if (!row.kind && row.assessmentId === attemptKey.assessmentId && row.status === "settled") {
        const answer = typeof row.answer === "string" ? row.answer : "";
        const judgement = judgeClaim(claim, answer);
        return {
          status: judgement.status,
          sourceId: typeof row.minerId === "string" ? row.minerId : "",
          url: typeof row.signalHash === "string" ? row.signalHash : "",
          ref: typeof row.receiptHash === "string" ? row.receiptHash : "",
          detail: judgement.detail,
        };
      }
    }
    return this.unresolved("reused a previously delivered purchase for this task");
  }
}

function parseLedger(text: string): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line) as Record<string, unknown>;
      if (row && typeof row === "object" && !Array.isArray(row)) rows.push(row);
    } catch {
      // a malformed line never blocks the ledger
    }
  }
  return rows;
}

function evidenceUrl(paid: TelegraphPurchase): string {
  if (paid.txHash && paid.explorerBaseUrl) return `${paid.explorerBaseUrl}/tx/${paid.txHash}`;
  if (paid.signalHash) return paid.signalHash;
  return paid.receiptHash;
}

function toPurchase(paid: TelegraphPurchase): Purchase {
  return {
    intent: paid.intent,
    minerId: paid.minerId,
    minerName: paid.minerName,
    minerRank: paid.minerRank,
    minerScore: paid.minerScore,
    amountUsdc: paid.amountUsdc,
    receiptHash: paid.receiptHash,
    signalHash: paid.signalHash,
    txHash: paid.txHash,
    answer: paid.answer,
    ...(paid.rail ? { rail: paid.rail } : {}),
    ...(paid.epochId !== undefined ? { epochId: paid.epochId } : {}),
    status: paid.status,
    selectedBy: paid.selectedBy,
    network: paid.network,
    chainId: paid.chainId,
    usdcContract: paid.usdcContract,
    explorerBaseUrl: paid.explorerBaseUrl,
    capturedAt: new Date().toISOString(),
  };
}

function toReceipt(paid: TelegraphPurchase): Receipt {
  return {
    receiptHash: paid.receiptHash,
    signalHash: paid.signalHash,
    txHash: paid.txHash,
    minerId: paid.minerId,
    amountUsdc: paid.amountUsdc,
    ...(paid.rail ? { rail: paid.rail } : {}),
    ...(paid.epochId !== undefined ? { epochId: paid.epochId } : {}),
    network: paid.network,
    chainId: paid.chainId,
    usdcContract: paid.usdcContract,
    explorerBaseUrl: paid.explorerBaseUrl,
    capturedAt: new Date().toISOString(),
  };
}
