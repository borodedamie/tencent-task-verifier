/**
 * The neutral verification contract. Only the subject adapter (src/subjects/*) knows an
 * ecosystem's agent output shape; everything here stays ecosystem-neutral.
 */

export type Verdict = "pass" | "fail" | "needs-more-intelligence";

export type ClaimKind = "factual" | "quantitative" | "attribution" | "timeline";

/** Whether independent evidence supports or contradicts the claim, or is still unknown. */
export type ClaimStatus = "supported" | "contradicted" | "unknown";

export interface Evidence {
  /** How the claim was checked: a keyless truth source, or a purchased answer. */
  via: "truth-source" | "purchased";
  /** Truth-source id (e.g. "github-check-suites") or the miner id that answered. */
  sourceId: string;
  /** Signal link, source URL or explorer link proving the answer. */
  url: string;
  /** Commit / version / reference that pins the evidence against later re-runs. */
  ref: string;
  /** Human-readable result of the check. */
  detail: string;
  capturedAt: string;
}

export interface Claim {
  id: string;
  text: string;
  kind: ClaimKind;
  status: ClaimStatus;
  /** Entity the claim is about (e.g. "Northwind Components Ltd"). */
  subject: string;
  /** Field/aspect the claim came from (e.g. "founded"). */
  aspect: string;
  /** The asserted value as a string (e.g. "2015", "Shenzhen", a URL). */
  expected: string;
  /** Answer-hiding question sent to a miner so it cannot echo the asserted value back. */
  verificationQuery: string;
  /** Optional structured target a truth source needs to address the claim (e.g. repo/ref). */
  target?: Record<string, string>;
  evidence?: Evidence;
}

/** One paid Telegraph answer captured as extra intelligence (see docs/EVIDENCE.md). */
export interface Purchase {
  intent: string;
  minerId: string;
  minerName: string;
  /** Rank/score snapshot at purchase time; null when the node gave none. */
  minerRank: number | null;
  minerScore: number | null;
  amountUsdc: number;
  receiptHash: string;
  signalHash: string;
  txHash: string;
  answer: string;
  rail?: "escrow";
  epochId?: number;
  status: "settled" | "failed";
  /** "our_choice" means a miner we explicitly preferred over the leaderboard. Self-funded only if it is our own miner. */
  selectedBy: "rank" | "our_choice" | "routed";
  network: string;
  chainId: number;
  usdcContract: string;
  explorerBaseUrl: string;
  capturedAt: string;
}

/** A payment receipt (the hackathon evidence format). */
export interface Receipt {
  receiptHash: string;
  signalHash: string;
  txHash: string;
  minerId: string;
  amountUsdc: number;
  rail?: "escrow";
  epochId?: number;
  network: string;
  chainId: number;
  usdcContract: string;
  explorerBaseUrl: string;
  capturedAt: string;
}

export interface TaskVerification {
  /** Subject identity: the agent/task being verified. */
  subject: string;
  task: string;
  output: string;
  claims: Claim[];
  verdict: Verdict;
  missingInfo: string[];
  extraIntelligence: Purchase[];
  receipts: Receipt[];
}
