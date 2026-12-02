import type { LlmConfig } from "../config.js";
import { HotLensError } from "../errors.js";

interface ChatMessage {
  role: "system" | "user";
  content: string;
}

interface ChatResponse {
  choices?: Array<{ message?: { content?: string } }>;
  error?: { message?: string };
}

/**
 * Calls any OpenAI-compatible /chat/completions endpoint. BYOK: the key never
 * leaves the user's machine except to the provider they configured.
 */
export async function chatJson(
  config: LlmConfig,
  messages: ChatMessage[],
  timeoutMs = 25000,
): Promise<string> {
  if (!config.apiKey) {
    throw new HotLensError(
      "LLM_NOT_CONFIGURED",
      "No LLM API key configured. Set HOTLENS_LLM_API_KEY to enable explanations.",
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: 0.2,
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new HotLensError(
        "LLM_HTTP_ERROR",
        `The LLM provider returned ${res.status}. Check HOTLENS_LLM_API_KEY, HOTLENS_LLM_BASE_URL and HOTLENS_LLM_MODEL. ${body.slice(0, 200)}`,
      );
    }

    const json = (await res.json()) as ChatResponse;
    const content = json.choices?.[0]?.message?.content;
    if (!content) {
      throw new HotLensError(
        "LLM_EMPTY_RESPONSE",
        `The LLM returned an empty response. ${json.error?.message ?? ""}`.trim(),
      );
    }
    return content;
  } catch (err) {
    if (err instanceof HotLensError) throw err;
    if ((err as Error).name === "AbortError") {
      throw new HotLensError("LLM_TIMEOUT", "The LLM did not respond within 25s.");
    }
    throw new HotLensError(
      "LLM_UNREACHABLE",
      `Could not reach the LLM endpoint at ${config.baseUrl}. ${(err as Error).message}`,
    );
  } finally {
    clearTimeout(timer);
  }
}
