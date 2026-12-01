export interface SubjectOutput {
  task: string;
  /** Entity the output is about (e.g. the company being vetted). */
  subject: string;
  output: string;
  /** Structured fields extracted from a structured agent result, if any. */
  fields: Record<string, unknown>;
}

const ENVELOPE_KEYS = new Set([
  "task",
  "query",
  "prompt",
  "answer",
  "content",
  "result",
  "message",
  "output",
]);

/** Keys that name the entity under verification, not a claim about it. */
const SUBJECT_KEYS = new Set([
  "subject",
  "name",
  "company",
  "company_name",
  "entity",
  "organization",
  "organisation",
]);

/**
 * Adapter for a Tencent Cloud ADP / Hunyuan agent result. The verifier core stays
 * ecosystem-neutral: only this adapter knows the Tencent agent output shape.
 *
 * Tencent ADP returns a JSON envelope (answer fields differ by app); Hunyuan returns an
 * `assistant` message. The concrete schema is not yet fixed, so this normalizer accepts a
 * structured object or free text, and is the single place to add the real field mapping
 * once live tasks run. Structured scalar fields become the consequential claims.
 */
export function normalizeTencentAdpOutput(raw: unknown): SubjectOutput {
  if (raw === null || raw === undefined) {
    return { task: "", subject: "", output: "", fields: {} };
  }
  if (typeof raw === "string") {
    return fromText(raw, "", {});
  }
  if (typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const output =
      firstString(obj.answer) ??
      firstString(obj.content) ??
      firstString(obj.result) ??
      firstString(obj.message) ??
      firstString(obj.output) ??
      JSON.stringify(obj);
    const task =
      firstString(obj.task) ?? firstString(obj.query) ?? firstString(obj.prompt) ?? "";
    return fromText(output, task, obj);
  }
  return { task: "", subject: "", output: String(raw), fields: {} };
}

/** Best-effort entity name from a task like "Supplier due diligence on X before …". */
function deriveSubjectFromTask(task: string): string {
  const m = task.match(
    /\b(?:on|about|regarding)\s+(.+?)(?=\s+(?:before|for|with|at|in|to|as|a|an|the)\b|$)/i,
  );
  return m?.[1]?.trim() ?? "";
}

/**
 * ADP multi-agent responses are markdown that wrap a ```json block (the structured
 * findings) with prose around it (assessment / recommendation). Pull that block so its
 * fields become individual claims; otherwise fall back to parsing the whole text.
 */
function fromText(
  output: string,
  task: string,
  envelope: Record<string, unknown>,
): SubjectOutput {
  const embedded = extractEmbeddedJson(output) ?? {};
  const subject =
    firstString(envelope.subject) ??
    firstString(envelope.name) ??
    firstString(envelope.company) ??
    firstString(envelope.company_name) ??
    firstString(envelope.entity) ??
    firstString(embedded.subject) ??
    deriveSubjectFromTask(task);
  const fields: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(embedded)) {
    if (k.toLowerCase() === "subject") continue;
    if (v === null || v === undefined) continue;
    fields[k] = v;
  }
  for (const [k, v] of Object.entries(envelope)) {
    if (ENVELOPE_KEYS.has(k) || SUBJECT_KEYS.has(k)) continue;
    if (v === null || v === undefined) continue;
    fields[k] = v;
  }
  return { task, subject, output, fields };
}

function extractEmbeddedJson(text: string): Record<string, unknown> | null {
  const direct = tryParseJson(text);
  if (direct) return direct;
  const fence = text.match(/```(?:json)?\s*\n?([\s\S]*?)```/i);
  if (fence) {
    const parsed = tryParseJson(fence[1]);
    if (parsed) return parsed;
  }
  return null;
}

function tryParseJson(text: string): Record<string, unknown> | null {
  const t = text.trim();
  if (!t.startsWith("{") && !t.startsWith("[")) return null;
  try {
    const value = JSON.parse(t);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    return null;
  }
  return null;
}

function firstString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (Array.isArray(value)) {
    for (const item of value) {
      const s = firstString(item);
      if (s) return s;
    }
    return undefined;
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return (
      firstString(obj.content) ??
      firstString(obj.text) ??
      firstString(obj.message) ??
      firstString(obj.answer)
    );
  }
  return undefined;
}
