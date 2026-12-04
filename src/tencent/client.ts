import { randomUUID } from "node:crypto";

/**
 * Programmatic Tencent access. ADP (智能体开发平台) exposes its published app through a
 * chat endpoint that streams Server-Sent Events; Hunyuan (混元) exposes an OpenAI-compatible
 * chat-completions endpoint. Both return the assistant answer as free text (which may wrap a
 * ```json block) plus the full raw payload, so the verifier can capture and judge either.
 */

export interface AdpChatOptions {
  appKey: string;
  query: string;
  visitorId?: string;
  /** Deployment region: "intl" (Tencent Cloud International) or "cn" (mainland China). Default "intl". */
  region?: "cn" | "intl";
  /** Full chat endpoint override; takes precedence over region. */
  chatUrl?: string;
}

export interface HunyuanChatOptions {
  apiKey: string;
  query: string;
  model?: string;
  /** Base URL override (e.g. the MaaS token hub `…/v1`); `/chat/completions` is appended. */
  chatUrl?: string;
}

export interface ChatResult {
  /** Assistant answer text (markdown, may embed a ```json block). */
  text: string;
  /** Full raw payload, retained for capture and later inspection. */
  raw: unknown;
}

// Deployment-region endpoints. International uses adp.tencentcloud.com, mainland China
// uses adp.tencent.com / cloud.tencent.com.
const ADP_CHAT_URLS: Record<"cn" | "intl", string> = {
  intl: "https://wss.lke.tencentcloud.com/adp/v2/chat",
  cn: "https://wss.lke.cloud.tencent.com/adp/v2/chat",
};

const HUNYUAN_BASE_URL = "https://api.hunyuan.cloud.tencent.com/v1";

export async function callAdpChat(opts: AdpChatOptions): Promise<ChatResult> {
  const visitor = opts.visitorId ?? `verifier-${randomUUID()}`;
  const chatUrl = opts.chatUrl ?? ADP_CHAT_URLS[opts.region ?? "intl"];
  const body = {
    RequestId: randomUUID(),
    ConversationId: randomUUID(),
    AppKey: opts.appKey,
    VisitorId: visitor,
    UserId: visitor,
    Contents: [{ Type: "text", Text: opts.query }],
    Incremental: true,
    SearchNetwork: "enable",
  };
  const res = await fetch(chatUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(
      `ADP chat HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`,
    );
  }
  const events = await parseSse(res);
  return {
    text: extractAnswerText(events),
    raw: { url: chatUrl, body: { ...body, AppKey: "REDACTED" }, events },
  };
}

export async function callHunyuanChat(
  opts: HunyuanChatOptions,
): Promise<ChatResult> {
  const body = {
    model: opts.model ?? "hunyuan-turbos-latest",
    messages: [{ role: "user", content: opts.query }],
  };
  const base = (opts.chatUrl ?? HUNYUAN_BASE_URL).replace(/\/+$/, "");
  const chatUrl = base.endsWith("/chat/completions")
    ? base
    : `${base}/chat/completions`;
  const res = await fetch(chatUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${opts.apiKey}`,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(
      `Hunyuan chat HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`,
    );
  }
  const json = (await res.json()) as Record<string, unknown>;
  const text = firstString(json, ["choices", 0, "message", "content"]) ?? "";
  return { text, raw: json };
}

/** Read an SSE stream into a list of JSON event payloads (ADP streams `data:` lines). */
async function parseSse(res: Response): Promise<Record<string, unknown>[]> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error("ADP response has no readable body");
  const decoder = new TextDecoder();
  let buffer = "";
  const events: Record<string, unknown>[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, nl).replace(/\r$/, "");
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const json = line.slice(5).trim();
      if (!json || json === "[DONE]") continue;
      try {
        const ev = JSON.parse(json);
        if (ev && typeof ev === "object")
          events.push(ev as Record<string, unknown>);
      } catch {
        // skip keep-alive / partial lines
      }
    }
  }
  return events;
}

/**
 * Pull the assistant's final text from the ADP SSE stream. The complete reply arrives in a
 * `message.done` event (Message.Contents[].Text) and again in `response.completed`
 * (Response.Messages[].Contents[].Text); with Incremental=true the text also streams as
 * `text.delta` chunks. Try the complete events first, then fall back to the deltas.
 */
export function extractAnswerText(events: Record<string, unknown>[]): string {
  // Multi-agent emits a message.done per orchestration step; the LAST one carries the
  // final answer (with the ```json result). Walk backwards so we don't grab an
  // intermediate step's output.
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    if (ev.Type === "message.done") {
      const t = joinContents(get(ev, ["Message", "Contents"]));
      if (t) return t;
    }
  }
  for (const ev of events) {
    if (ev.Type === "response.completed") {
      const messages = get(ev, ["Response", "Messages"]);
      if (Array.isArray(messages)) {
        for (const m of messages) {
          const t = joinContents(get(m, ["Contents"]));
          if (t) return t;
        }
      }
    }
  }
  return events
    .filter((e) => e.Type === "text.delta" && typeof e.Text === "string")
    .map((e) => e.Text as string)
    .join("");
}

function get(root: unknown, path: (string | number)[]): unknown {
  let cur = root;
  for (const key of path) {
    if (
      cur &&
      typeof cur === "object" &&
      key in (cur as Record<string, unknown>)
    ) {
      cur = (cur as Record<string, unknown>)[key as string];
    } else {
      return undefined;
    }
  }
  return cur;
}

function joinContents(contents: unknown): string {
  if (!Array.isArray(contents)) return "";
  return contents
    .map((c) => {
      const t = (c as Record<string, unknown> | undefined)?.Text;
      return typeof t === "string" ? t : "";
    })
    .join("");
}

/** Walk a path into an object/array; if it lands on a string return it, if on a
 *  `{Type,Text}[]` array join their `Text`. */
function firstString(
  root: unknown,
  path: (string | number)[],
): string | undefined {
  let cur: unknown = root;
  for (const key of path) {
    if (
      cur &&
      typeof cur === "object" &&
      key in (cur as Record<string, unknown>)
    ) {
      cur = (cur as Record<string, unknown>)[key as string];
    } else {
      return undefined;
    }
  }
  if (typeof cur === "string" && cur.trim()) return cur.trim();
  if (Array.isArray(cur)) {
    const parts = cur
      .map((c) => firstString(c, ["Text"]))
      .filter((s): s is string => Boolean(s));
    if (parts.length) return parts.join("\n");
  }
  return undefined;
}
