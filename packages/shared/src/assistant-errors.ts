// Assistant failures, named. The server classifies what the model provider said into one stable code
// and sends {error, code}; every screen picks its words from the code. Messages are calm, one line,
// and always say what to do next. They never include the key or anything the provider sent back.

export type AssistantErrorCode =
  | "key_missing"
  | "key_refused"
  | "rate_limited"
  | "model_unavailable"
  | "provider_down"
  | "provider_refused"
  | "ai_off"
  | "offline";

export const ASSISTANT_ERROR_CODES: AssistantErrorCode[] = [
  "key_missing", "key_refused", "rate_limited", "model_unavailable", "provider_down", "provider_refused", "ai_off", "offline",
];

export function isAssistantErrorCode(v: unknown): v is AssistantErrorCode {
  return typeof v === "string" && (ASSISTANT_ERROR_CODES as string[]).includes(v);
}

/**
 * What one failed provider response means. `detail` is the provider's own error text, read only to
 * tell "this model does not exist" apart from other refusals; it is never shown to the person.
 */
export function classifyProviderFailure(status: number, detail = ""): AssistantErrorCode {
  const d = detail.toLowerCase();
  if (status === 401 || status === 403) return "key_refused";
  if (status === 402) return "rate_limited";
  if (status === 429) return "rate_limited";
  if (status === 404) return "model_unavailable";
  if (status >= 400 && status < 500 && /\b(model|endpoints?)\b/.test(d) && /(not (a )?valid|not found|no endpoints|does not exist|unknown|unavailable|not available|not supported)/.test(d)) {
    return "model_unavailable";
  }
  if (status === 0 || status === 408 || status >= 500) return "provider_down";
  return "provider_refused";
}

/**
 * When several models were tried and none answered, the one reason to report. The person's own model
 * being unavailable matters most (they need to pick another), then a used-up limit, then an outage.
 */
export function overallFailure(codes: AssistantErrorCode[]): AssistantErrorCode {
  if (!codes.length) return "provider_down";
  if (codes[0] === "model_unavailable") return "model_unavailable";
  if (codes.includes("rate_limited")) return "rate_limited";
  if (codes.every((c) => c === "model_unavailable")) return "model_unavailable";
  return "provider_down";
}

export interface AssistantErrorView {
  code: AssistantErrorCode;
  /** One calm line, with the next step. */
  message: string;
  /** Show a "Settings › Assistant" link. */
  settings: boolean;
  /** Offer "Turn off the assistant". */
  turnOff: boolean;
  /** The failure may pass by itself, so "Try again" makes sense. */
  retry: boolean;
}

/** Words for each code. `provider` names the key ("Your OpenRouter key…"). */
export function assistantErrorView(code: AssistantErrorCode, provider: "openrouter" | "openai_compatible" = "openrouter"): AssistantErrorView {
  const keyName = provider === "openrouter" ? "OpenRouter key" : "provider key";
  switch (code) {
    case "key_missing":
      return { code, message: "Add an API key in Settings › Assistant first.", settings: true, turnOff: true, retry: false };
    case "key_refused":
      return { code, message: `Your ${keyName} was refused. Check it in Settings › Assistant.`, settings: true, turnOff: true, retry: false };
    case "rate_limited":
      return {
        code,
        message: "The free model’s limit is used up for today. Try later, choose another model, or turn the assistant off in Settings › Assistant.",
        settings: true, turnOff: true, retry: false,
      };
    case "model_unavailable":
      return { code, message: "That model isn’t available. Pick another in Settings › Assistant.", settings: true, turnOff: false, retry: false };
    case "provider_refused":
      return { code, message: "The provider turned the request down. Try again, or pick another model in Settings › Assistant.", settings: true, turnOff: false, retry: true };
    case "ai_off":
      return { code, message: "The assistant is turned off. You can turn it on in Settings › Assistant.", settings: true, turnOff: false, retry: false };
    case "offline":
      return { code, message: "Can’t reach your Hours server. Check the connection and try again.", settings: false, turnOff: false, retry: true };
    case "provider_down":
    default:
      return { code: "provider_down", message: "The assistant didn’t answer. Try again in a minute.", settings: false, turnOff: false, retry: true };
  }
}
