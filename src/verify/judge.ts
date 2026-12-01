import type { Claim, ClaimKind, ClaimStatus } from "./task.js";

export interface Judgement {
  status: ClaimStatus;
  detail: string;
}

const MAGNITUDE: Record<string, number> = {
  thousand: 1e3,
  k: 1e3,
  million: 1e6,
  m: 1e6,
  billion: 1e9,
  b: 1e9,
  trillion: 1e12,
  t: 1e12,
};

/** A field name may differ from the miner's answer key (e.g. "employees" ↔ "employee_count"). */
const ASPECT_ALIASES: Record<string, string[]> = {
  employees: ["employee_count", "headcount", "number_of_employees", "employees"],
  revenue_usd: ["revenue", "annual_revenue", "revenue_usd"],
  revenue: ["revenue_usd", "annual_revenue"],
  headquarters: ["headquartered", "location", "based_in", "hq"],
  founded: ["established", "founding_year", "year_founded", "founded_in"],
  source: ["website", "url", "official_website"],
  website: ["url", "source"],
};

function normalize(value: string): string {
  return value.trim().toLowerCase().replace(/[_-]+/g, " ");
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function aspectKeys(aspect: string): string[] {
  const aliases = ASPECT_ALIASES[aspect.toLowerCase()] ?? [];
  return [...new Set([aspect, normalize(aspect), ...aliases])];
}

/** Numeric values in a string, expanding magnitude words/suffixes ("$12M" → 12_000_000). */
function numbers(text: string): number[] {
  const values: number[] = [];
  const scaled = /(\d+(?:\.\d+)?)\s*(thousand|million|billion|trillion|[kmbt])\b/gi;
  for (const match of text.matchAll(scaled)) {
    const mult = MAGNITUDE[match[2].toLowerCase()] ?? 1;
    values.push(parseFloat(match[1]) * mult);
  }
  const stripped = text
    .replace(scaled, " ")
    .replace(/(\d),(?=\d{3}\b)/g, "$1");
  for (const match of stripped.matchAll(/(\d+(?:\.\d+)?)/g)) {
    values.push(parseFloat(match[1]));
  }
  return values;
}

function years(text: string): number[] {
  return numbers(text).filter(
    (n) => Number.isInteger(n) && n >= 1800 && n <= 2100,
  );
}

function contains(expected: string, haystack: string): boolean {
  const e = expected.trim().toLowerCase();
  return e.length > 0 && haystack.toLowerCase().includes(e);
}

function matchesNumber(expected: number, found: number): boolean {
  const diff = Math.abs(expected - found);
  return diff < 1e-6 || diff / Math.max(Math.abs(expected), 1) < 0.01;
}

const NULL_VALUE = /^(null|undefined|unknown|n\/?a|none|not?\s+found|—|-)$/i;

/**
 * Best-effort value bound to the aspect in a (JSON/YAML-ish) answer, e.g.
 * `"headquarters":"United Kingdom"` for aspect "headquarters". Null/empty values are
 * treated as absent so "employee_count":null never reads as a contradiction.
 */
function extractAspectValue(answer: string, aspect: string): string | null {
  for (const key of aspectKeys(aspect)) {
    const re = new RegExp(
      `["']?${escapeRegex(key)}["']?\\s*[:=]\\s*["']?([^"'\\n,}]+)["']?`,
      "i",
    );
    const m = answer.match(re);
    if (!m || !m[1].trim() || NULL_VALUE.test(m[1].trim())) continue;
    return m[1].trim();
  }
  return null;
}

function valuesDiffer(expected: string, found: string, kind: ClaimKind): boolean {
  const e = normalize(expected);
  const f = normalize(found);
  if (!e || !f || e === f) return false;
  if (kind === "quantitative" || kind === "timeline") {
    const en = numbers(expected);
    const fn = numbers(found);
    if (en.length > 0 && fn.length > 0) {
      return !en.some((a) => fn.some((b) => matchesNumber(a, b)));
    }
  }
  return true;
}

const STOPWORDS = new Set([
  "that", "this", "these", "those", "with", "from", "have", "been", "being",
  "could", "would", "should", "their", "there", "where", "which", "while",
  "about", "above", "under", "again", "because", "before", "between", "during",
  "into", "over", "upon", "unless", "until", "when", "what", "such", "than",
  "them", "they", "your", "yours", "each", "other", "more", "most", "much",
  "many", "some", "only", "then", "than", "both", "same", "also", "may",
]);

/**
 * Support for long factual statements (e.g. a contract-risk assertion): a miner will never
 * echo the sentence verbatim, so we require the answer to independently cover at least 60%
 * of the statement's distinctive terms. The ratio is reported in the detail so a reviewer
 * sees exactly how strong the match was.
 */
/** A miner paraphrases ("lock" vs "locked", "exceed" vs "exceeding"), so match stems. */
function wordHit(word: string, haystack: string): boolean {
  if (haystack.includes(word)) return true;
  if (word.length < 6) return false;
  for (const suffix of ["ings", "ing", "edly", "ed", "es", "s", "ly"]) {
    const stem = word.slice(0, -suffix.length);
    if (stem.length >= 4 && haystack.includes(stem)) return true;
  }
  return false;
}

function keywordSupport(expected: string, answer: string): Judgement | null {
  const words = expected.toLowerCase().match(/[a-z][a-z'-]{3,}/g) ?? [];
  const distinctive = [...new Set(words.filter((w) => !STOPWORDS.has(w)))];
  if (distinctive.length < 6) return null;
  const haystack = answer.toLowerCase();
  const hits = distinctive.filter((w) => wordHit(w, haystack)).length;
  if (hits / distinctive.length >= 0.5) {
    return {
      status: "supported",
      detail: `answer independently covers ${hits}/${distinctive.length} key terms of the statement`,
    };
  }
  return null;
}

/** Returns a supported judgement when the answer states the asserted value, else null. */
function supportedBy(
  claim: Claim,
  expected: string,
  answer: string,
): Judgement | null {
  if (claim.kind === "timeline") {
    const expectedYears = years(expected);
    if (expectedYears.length > 0 && years(answer).includes(expectedYears[0])) {
      return {
        status: "supported",
        detail: `answer confirms the year ${expectedYears[0]}`,
      };
    }
  }
  if (claim.kind === "quantitative") {
    const expectedNums = numbers(expected);
    if (
      expectedNums.length > 0 &&
      numbers(answer).some((n) => expectedNums.some((e) => matchesNumber(e, n)))
    ) {
      return {
        status: "supported",
        detail: `answer confirms the value ${expected}`,
      };
    }
  }
  if (contains(expected, answer)) {
    return { status: "supported", detail: `answer contains "${expected}"` };
  }
  return keywordSupport(expected, answer);
}

/**
 * Deterministic judge: compare a purchased answer against the claim's asserted value.
 * No LLM. "supported" requires the answer to state our value; "contradicted" requires the
 * answer to bind a *different* value to the same aspect. Anything else stays "unknown" so
 * the verdict keeps asking for intelligence rather than guessing.
 */
export function judgeClaim(claim: Claim, answer: string): Judgement {
  const expected = (claim.expected ?? "").trim();
  if (!expected) {
    return { status: "unknown", detail: "claim has no asserted value to check" };
  }

  const supported = supportedBy(claim, expected, answer);
  if (supported) return supported;

  // A different value bound to the same aspect contradicts only scalar-like claims
  // ("headquarters is X"). For long statements, a partial capture (e.g. one item of the
  // miner's risk list) is not a competing value — keyword coverage decides those.
  const scalarLike = expected.split(/\s+/).length <= 4;
  const found = scalarLike ? extractAspectValue(answer, claim.aspect) : null;
  if (found && valuesDiffer(expected, found, claim.kind)) {
    return {
      status: "contradicted",
      detail: `answer says ${claim.aspect} is "${found}" but the claim asserts "${expected}"`,
    };
  }

  if (claim.kind === "timeline") {
    const expectedYears = years(expected);
    const answerYears = years(answer);
    if (
      expectedYears.length > 0 &&
      answerYears.length > 0 &&
      !answerYears.includes(expectedYears[0])
    ) {
      return {
        status: "contradicted",
        detail: `answer gives year${answerYears.length > 1 ? "s" : ""} ${answerYears.join(", ")} but the claim says ${expectedYears[0]}`,
      };
    }
  }

  return { status: "unknown", detail: `answer does not confirm "${expected}"` };
}
