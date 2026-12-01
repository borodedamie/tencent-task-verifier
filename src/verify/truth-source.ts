import type { Claim, ClaimStatus } from "./task.js";

export interface TruthSourceResult {
  status: ClaimStatus;
  detail: string;
  url: string;
  ref: string;
}

/**
 * A keyless public API that independently checks a claim without spending money. The
 * pattern is reused from telegraph-code-patch-verify's `truth_sources/` (GitHub check
 * suites, GitLab pipeline, Codeberg status). Keyless sources are rate-limited
 * (GitHub ~60/hr/IP), so calls are cached by the caller where needed.
 */
export interface TruthSource {
  id: string;
  /** Whether this source can independently check the claim. */
  matches(claim: Claim): boolean;
  /** Keyless check. Never spends money. */
  check(claim: Claim): Promise<TruthSourceResult>;
}

interface CheckSuite {
  id?: number;
  status?: string | null;
  conclusion?: string | null;
  app?: { name?: string } | null;
}

function conclusionOf(suites: CheckSuite[]): { status: ClaimStatus; detail: string } {
  if (suites.length === 0) {
    return { status: "unknown", detail: "no check suites reported for this commit" };
  }
  const failed = suites.filter(
    (s) =>
      s.conclusion === "failure" ||
      s.conclusion === "timed_out" ||
      s.conclusion === "cancelled",
  );
  const succeeded = suites.filter((s) => s.conclusion === "success");
  if (failed.length > 0) {
    return {
      status: "contradicted",
      detail: `${failed.length} of ${suites.length} check suites failed`,
    };
  }
  if (succeeded.length > 0) {
    return {
      status: "supported",
      detail: `${succeeded.length} of ${suites.length} check suites passed`,
    };
  }
  // Skipped-only or inconclusive suites carry no verdict (Repo B's zero-job trap).
  return { status: "unknown", detail: "check suites have no conclusive result" };
}

/**
 * First truth-source adapter: a keyless GitHub check-suites read. It verifies claims of
 * the form "commit <ref> in <owner/repo> passed CI". Enterprise-domain sources (company
 * registry, sanctions list, EDGAR filings) are added the same way behind this interface.
 */
export const githubCheckSuites: TruthSource = {
  id: "github-check-suites",
  matches(claim) {
    const t = claim.target;
    return (
      !!t &&
      typeof t.repo === "string" &&
      typeof t.ref === "string" &&
      /^[\w.-]+\/[\w.-]+$/.test(t.repo)
    );
  },
  async check(claim) {
    const t = claim.target!;
    const url = `https://api.github.com/repos/${t.repo}/commits/${t.ref}/check-suites`;
    const res = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "telegraph-enterprise-verifier",
      },
    });
    if (res.status === 404) {
      return { status: "unknown", detail: "commit not found", url, ref: t.ref };
    }
    if (res.status === 403 || res.status === 429) {
      return {
        status: "unknown",
        detail: `rate-limited or forbidden (HTTP ${res.status})`,
        url,
        ref: t.ref,
      };
    }
    if (!res.ok) {
      return { status: "unknown", detail: `HTTP ${res.status}`, url, ref: t.ref };
    }
    const body = (await res.json()) as { check_suites?: CheckSuite[] };
    const { status, detail } = conclusionOf(body.check_suites ?? []);
    return { status, detail, url, ref: t.ref };
  },
};

function allUrls(value: string): string[] {
  return value.match(/https?:\/\/[^\s,;"'|]+/gi) ?? [];
}

/**
 * Keyless check that a claimed source URL actually resolves. Enterprise due-diligence
 * output cites a source link; an unreachable or non-2xx link contradicts the claim, while
 * a reachable one supports it.
 */
export const httpsSource: TruthSource = {
  id: "https-source",
  matches(claim) {
    return claim.kind === "attribution" && allUrls(claim.expected ?? "").length > 0;
  },
  async check(claim) {
    // Agents cite several sources per answer; the citation is good if any cited URL
    // resolves. A 401/403/429 means the site exists but blocks our bot — inconclusive,
    // never a contradiction. Only a genuinely broken/unreachable link contradicts.
    const urls = allUrls(claim.expected ?? "").slice(0, 5);
    const broken: string[] = [];
    const blocked: string[] = [];
    for (const url of urls) {
      try {
        const res = await fetch(url, {
          method: "GET",
          redirect: "follow",
          signal: AbortSignal.timeout(10_000),
          headers: { "User-Agent": "telegraph-enterprise-verifier" },
        });
        if (res.ok) {
          return {
            status: "supported",
            detail: `source reachable (HTTP ${res.status})${urls.length > 1 ? ` — 1 of ${urls.length} cited` : ""}`,
            url,
            ref: url,
          };
        }
        if (res.status === 401 || res.status === 403 || res.status === 429) {
          blocked.push(`${url} -> HTTP ${res.status}`);
        } else {
          broken.push(`${url} -> HTTP ${res.status}`);
        }
      } catch (err) {
        broken.push(`${url} -> ${String(err).slice(0, 80)}`);
      }
    }
    if (blocked.length > 0 && broken.length === 0) {
      return {
        status: "unknown",
        detail: `cited sources block automated checks: ${blocked.join("; ")}`.slice(0, 300),
        url: urls[0] ?? "",
        ref: urls[0] ?? "",
      };
    }
    return {
      status: "contradicted",
      detail: `no cited source reachable: ${[...broken, ...blocked].join("; ")}`.slice(0, 300),
      url: urls[0] ?? "",
      ref: urls[0] ?? "",
    };
  },
};

export const truthSources: TruthSource[] = [githubCheckSuites, httpsSource];
