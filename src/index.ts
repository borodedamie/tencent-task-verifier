import type { Claim, TaskVerification } from "./verify/task.js";
import { decompose } from "./verify/decompose.js";
import { resolveClaim, type PurchaseResolution } from "./verify/evidence.js";
import { decide } from "./verify/verdict.js";
import { normalizeTencentAdpOutput } from "./subjects/tencent-adp.js";
import type { Purchaser } from "./verify/purchase.js";

export * from "./verify/task.js";
export { decompose } from "./verify/decompose.js";
export { resolveClaim, type PurchaseResolution } from "./verify/evidence.js";
export { decide } from "./verify/verdict.js";
export { truthSources, githubCheckSuites } from "./verify/truth-source.js";
export { normalizeTencentAdpOutput } from "./subjects/tencent-adp.js";
export {
  Purchaser,
  contentHash,
  type VerifyKey,
  type PurchaserOptions,
} from "./verify/purchase.js";

export interface VerifyOptions {
  subject: string;
  /** Overrides the task read from the agent output. */
  task?: string;
  /** Tencent ADP / Hunyuan agent result (structured JSON or free text). */
  rawOutput: unknown;
  /**
   * Optional approved purchaser (testnet, escrow pre-funded). Omitted means no spend: claims
   * a truth source cannot check stay "unknown" and the verdict is "needs-more-intelligence".
   */
  purchaser?: Purchaser;
}

/**
 * Verify an enterprise agent's task: normalize the output, decompose consequential claims,
 * resolve each claim through a keyless truth source or an approved purchase, then decide.
 */
export async function verifyAgent(options: VerifyOptions): Promise<TaskVerification> {
  const normalized = normalizeTencentAdpOutput(options.rawOutput);
  const task = options.task ?? normalized.task;
  const output = normalized.output;

  const claims = decompose({
    task,
    subject: normalized.subject || options.subject,
    fields: normalized.fields,
    output,
  });

  let resolved: Claim[];
  if (options.purchaser) {
    // Purchases run serially: the ledger idempotency check must see the previous claim's
    // recorded purchase before the next one buys, or the same task could double-spend.
    resolved = [];
    for (const claim of claims) {
      resolved.push(await resolveClaim(claim, (c) => options.purchaser!.buy(c)));
    }
  } else {
    // No spend: truth-source checks are keyless and safe to run in parallel.
    resolved = await Promise.all(claims.map((claim) => resolveClaim(claim)));
  }

  const { verdict, missingInfo } = decide(resolved);

  return {
    subject: options.subject,
    task,
    output,
    claims: resolved,
    verdict,
    missingInfo,
    extraIntelligence: options.purchaser?.extraIntelligence ?? [],
    receipts: options.purchaser?.receipts ?? [],
  };
}
