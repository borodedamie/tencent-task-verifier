import type { Claim, ClaimStatus, Evidence } from "./task.js";
import { truthSources } from "./truth-source.js";

/** A purchased answer for one claim, classified by the caller after the miner answers. */
export interface PurchaseResolution {
  status: ClaimStatus;
  sourceId: string;
  url: string;
  ref: string;
  detail: string;
}

/**
 * Resolve one claim via the cheapest independent route: a keyless truth source where one
 * matches, else (when approved) a purchased Telegraph answer. Purchases are never made
 * here automatically: the caller passes an explicit `buy` hook only after spend approval
 * and escrow pre-funding (docs/HANDOVER.md §7).
 */
export async function resolveClaim(
  claim: Claim,
  buy?: (claim: Claim) => Promise<PurchaseResolution>,
): Promise<Claim> {
  for (const source of truthSources) {
    if (!source.matches(claim)) continue;
    const result = await source.check(claim);
    return withEvidence(claim, "truth-source", result.status, {
      sourceId: source.id,
      url: result.url,
      ref: result.ref,
      detail: result.detail,
    });
  }
  // Never buy to "verify" a missing value (the agent said "Not found"): there is no
  // asserted claim to confirm, so the claim correctly stays "unknown" without spending.
  if (buy && claim.expected !== "") {
    const answer = await buy(claim);
    return withEvidence(claim, "purchased", answer.status, {
      sourceId: answer.sourceId,
      url: answer.url,
      ref: answer.ref,
      detail: answer.detail,
    });
  }
  return claim;
}

function withEvidence(
  claim: Claim,
  via: Evidence["via"],
  status: ClaimStatus,
  rest: Omit<Evidence, "via" | "capturedAt">,
): Claim {
  claim.status = status;
  claim.evidence = { via, ...rest, capturedAt: new Date().toISOString() };
  return claim;
}
