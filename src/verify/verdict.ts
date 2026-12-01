import type { Claim, Verdict } from "./task.js";

export interface Decision {
  verdict: Verdict;
  missingInfo: string[];
}

/**
 * Go/no-go rule over resolved claims:
 *  - any contradicted claim fails the task;
 *  - otherwise any still-unknown claim needs more intelligence;
 *  - all claims supported passes.
 */
export function decide(claims: Claim[]): Decision {
  const contradicted = claims.filter((c) => c.status === "contradicted");
  const unknown = claims.filter((c) => c.status === "unknown");
  const missingInfo = unknown.map((c) => c.text);
  if (contradicted.length > 0) {
    return { verdict: "fail", missingInfo };
  }
  if (unknown.length > 0) {
    return { verdict: "needs-more-intelligence", missingInfo };
  }
  return { verdict: "pass", missingInfo: [] };
}
