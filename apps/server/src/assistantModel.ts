// OpenAI-compatible chat completions client (OpenRouter by default). Tries the job's model, then each
// fallback in order when a model is busy (429) or failing (5xx). Retries are capped so a bad day at the
// provider cannot burn through the person's free daily quota. The key is never logged or returned.

export const OPENROUTER_BASE = "https://openrouter.ai/api/v1";
/** Total HTTP attempts for one completion, across all models. */
export const MAX_ATTEMPTS = 3;
const TIMEOUT_MS = 60_000;

export type Provider = "openrouter" | "openai_compatible";

export interface AiConfig {
  provider: Provider;
  base_url: string;
  key: string;
}

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export class AssistantError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

/** Swappable for tests, which point it at a fake endpoint. */
export const modelDeps = { fetch: (input: string, init: RequestInit) => fetch(input, init) };

export function endpoint(cfg: Pick<AiConfig, "provider" | "base_url">): string {
  const base = (cfg.base_url || (cfg.provider === "openrouter" ? OPENROUTER_BASE : "")).replace(/\/+$/, "");
  if (!/^https?:\/\//.test(base)) throw new AssistantError("Set a base URL for the provider in Settings › Assistant.", 400);
  return `${base}/chat/completions`;
}

/** Unique models in order: the job's model first, then fallbacks. Empty names are dropped. */
export function modelOrder(primary: string, fallbacks: string[]): string[] {
  return [...new Set([primary, ...fallbacks].map((m) => m.trim()).filter(Boolean))];
}

export interface CompletionResult {
  message: ChatMessage;
  model: string;
}

/**
 * One completion. `onRequest` runs before every HTTP attempt so the caller can count usage.
 * Throws AssistantError with a plain message the person can read.
 */
export async function complete(
  cfg: AiConfig,
  models: string[],
  body: { messages: ChatMessage[]; tools?: unknown[] },
  onRequest: () => Promise<void> = async () => {},
): Promise<CompletionResult> {
  if (!models.length) throw new AssistantError("Choose a model in Settings › Assistant.", 400);
  const url = endpoint(cfg);
  let attempts = 0;
  let lastBusy = false;
  for (const model of models) {
    if (attempts >= MAX_ATTEMPTS) break;
    attempts++;
    await onRequest();
    let res: Response;
    try {
      res = await modelDeps.fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${cfg.key}`,
          "x-title": "Hours",
        },
        body: JSON.stringify({
          model,
          messages: body.messages,
          ...(body.tools?.length ? { tools: body.tools, tool_choice: "auto" } : {}),
          temperature: 0.2,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      // Network error or timeout: treat like a busy model and try the next one.
      lastBusy = true;
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      lastBusy = true;
      await res.body?.cancel().catch(() => {});
      continue;
    }
    const json = (await res.json().catch(() => null)) as { choices?: { message?: ChatMessage }[]; error?: { message?: string } } | null;
    if (res.status === 401 || res.status === 403) throw new AssistantError("The provider did not accept the key. Check it in Settings › Assistant.", 400);
    if (!res.ok) {
      const detail = typeof json?.error?.message === "string" ? json.error.message.slice(0, 200) : `status ${res.status}`;
      throw new AssistantError(`The provider refused the request (${detail}).`, 502);
    }
    const message = json?.choices?.[0]?.message;
    if (!message) throw new AssistantError("The provider sent an empty answer.", 502);
    return { message: { role: "assistant", content: message.content ?? null, tool_calls: message.tool_calls }, model };
  }
  throw new AssistantError(
    lastBusy ? "Every model is busy right now. Try again in a minute." : "No model answered.",
    503,
  );
}
