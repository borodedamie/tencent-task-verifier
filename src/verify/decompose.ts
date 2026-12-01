import type { Claim, ClaimKind } from "./task.js";

export interface DecomposeInput {
  task: string;
  /** Entity the output is about (e.g. the company being vetted). */
  subject: string;
  /** Structured fields extracted by the subject adapter, if any. */
  fields: Record<string, unknown>;
  /** Raw text fallback when the output is unstructured. */
  output: string;
}

/**
 * Turn a task's output into consequential claims: single, checkable assertions whose truth
 * changes the decision. Decomposition is deterministic and uses no LLM (the same policy as
 * the PR agent): the subject adapter owns the raw-output-to-fields mapping, and each field
 * becomes one claim here.
 */
export function decompose(input: DecomposeInput): Claim[] {
  const claims: Claim[] = [];
  let i = 0;
  for (const [key, value] of Object.entries(input.fields)) {
    if (value === undefined || value === null) continue;
    // List fields (e.g. "risks", "key_metrics") decompose into one claim per item: the
    // whole array as a single blob would never be independently checkable.
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item === undefined || item === null) continue;
        const text = typeof item === "string" ? item : JSON.stringify(item);
        if (isMissing(text)) continue;
        claims.push({
          id: `claim-${i++}`,
          text: `${key}: ${text}`,
          kind: classify(key),
          status: "unknown",
          subject: input.subject,
          aspect: key,
          expected: text,
          verificationQuery: listQueryFor(input.subject, key),
        });
      }
      continue;
    }
    const missing = typeof value === "string" && isMissing(value);
    const expected = missing
      ? ""
      : typeof value === "string"
        ? value
        : JSON.stringify(value);
    claims.push({
      id: `claim-${i++}`,
      text: `${key}: ${missing ? value : expected}`,
      kind: classify(key),
      status: "unknown",
      subject: input.subject,
      aspect: key,
      expected,
      verificationQuery: verificationQueryFor(input.subject, key),
    });
  }
  // Unstructured output: one whole-output claim, so nothing consequential is silently dropped.
  if (claims.length === 0 && input.output.trim()) {
    claims.push({
      id: "claim-0",
      text: input.output.trim(),
      kind: "factual",
      status: "unknown",
      subject: input.subject,
      aspect: "output",
      expected: input.output.trim(),
      verificationQuery: input.output.trim(),
    });
  }
  return claims;
}

const QUESTION_TEMPLATES: Record<string, (subject: string) => string> = {
  founded: (s) => `When was ${s} founded?`,
  established: (s) => `When was ${s} established?`,
  employees: (s) => `How many employees does ${s} have?`,
  headcount: (s) => `How many employees does ${s} have?`,
  revenue: (s) => `What was ${s}'s annual revenue last year?`,
  revenue_usd: (s) => `What was ${s}'s annual revenue last year?`,
  headquarters: (s) => `Where is ${s} headquartered?`,
  source: (s) => `What is the official website of ${s}?`,
  website: (s) => `What is the official website of ${s}?`,
  valuation: (s) => `What is the latest known valuation of ${s}?`,
  valuation_usd: (s) => `What is the latest known valuation of ${s}?`,
  thesis: (s) => `Would an investor consider investing in ${s}? Summarize the key reasons.`,
};

/** Neutral questions for list fields: ask the same open question, never echo the item. */
const LIST_QUESTIONS: Record<string, (subject: string) => string> = {
  risks: (s) => `What are the key risks of ${s}?`,
  key_metrics: (s) => `What are the most important metrics for evaluating ${s}?`,
};

function isMissing(value: string): boolean {
  return /^(not found|unknown|unavailable|unable to confirm|n\/?a|none|—|-)$/i.test(
    value.trim(),
  );
}

function listQueryFor(subject: string, aspect: string): string {
  const entity = subject.trim() || "the subject";
  const template = LIST_QUESTIONS[aspect.toLowerCase()];
  return template ? template(entity) : `What are the key points about ${entity}?`;
}

function verificationQueryFor(subject: string, aspect: string): string {
  const entity = subject.trim() || "the subject";
  const template = QUESTION_TEMPLATES[aspect.toLowerCase()];
  if (template) return template(entity);
  const words = aspect.replace(/[_-]+/g, " ").trim();
  return `What is the ${words} of ${entity}?`;
}

function classify(fieldName: string): ClaimKind {
  const k = fieldName.toLowerCase();
  if (/(count|number|amount|revenue|employee|headcount|size|valuation)/.test(k)) {
    return "quantitative";
  }
  if (/(founded|date|year|since|period|deadline|established)/.test(k)) {
    return "timeline";
  }
  if (/(source|author|report|reference|cited|by|link)/.test(k)) {
    return "attribution";
  }
  return "factual";
}
