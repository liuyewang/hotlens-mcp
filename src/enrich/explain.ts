import type { AppConfig } from "../config.js";
import { HotLensError } from "../errors.js";
import type { Confidence, DegradedExplanation, Explanation, Sentiment } from "../types.js";
import { chatJson } from "./llm.js";
import { SYSTEM_PROMPT, buildUserPrompt } from "./prompt.js";

const SENTIMENTS: Sentiment[] = ["positive", "negative", "neutral", "contested"];
const CONFIDENCES: Confidence[] = ["low", "medium", "high"];

/** Strips markdown fences and isolates the outermost JSON object. */
export function extractJson(raw: string): string {
  const trimmed = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("No JSON object found in model output");
  }
  return trimmed.slice(start, end + 1);
}

export function validateExplanation(value: unknown): Explanation {
  const obj = value as Record<string, unknown>;
  const str = (k: string) => (typeof obj[k] === "string" ? (obj[k] as string).trim() : "");

  const titleEn = str("title_en");
  const background = str("background");
  const why = str("why_it_matters");
  if (!titleEn || !background || !why) {
    throw new Error("Model output is missing title_en / background / why_it_matters");
  }

  const entities = Array.isArray(obj.entities)
    ? obj.entities.filter((e): e is string => typeof e === "string")
    : [];

  const sentiment = SENTIMENTS.includes(str("sentiment") as Sentiment)
    ? (str("sentiment") as Sentiment)
    : "neutral";

  const confidence = CONFIDENCES.includes(str("confidence") as Confidence)
    ? (str("confidence") as Confidence)
    : "low";

  const caveats = str("caveats");

  return {
    title_en: titleEn,
    background,
    why_it_matters: why,
    entities,
    sentiment,
    confidence,
    ...(caveats ? { caveats } : {}),
  };
}

export async function explainTitle(
  input: { title: string; platform?: string; heat?: string; summary?: string },
  config: AppConfig,
): Promise<Explanation | DegradedExplanation> {
  if (!config.llm.apiKey) {
    return {
      degraded: true,
      reason: "HOTLENS_LLM_API_KEY not set",
      item: { title: input.title, platform: input.platform },
      hint:
        "Set HOTLENS_LLM_API_KEY (and optionally HOTLENS_LLM_BASE_URL / HOTLENS_LLM_MODEL) to enable English context explanation. Any OpenAI-compatible endpoint works.",
    };
  }

  const messages = [
    { role: "system" as const, content: SYSTEM_PROMPT },
    { role: "user" as const, content: buildUserPrompt(input) },
  ];

  // Models occasionally wrap JSON in prose or drop a required field. Retrying
  // once is cheap and recovers most of those; the second failure degrades
  // rather than throwing, because a thrown SyntaxError is useless to an agent
  // and to the person reading it.
  let lastReason = "";
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    let raw: string;
    try {
      raw = await chatJson(config.llm, messages);
    } catch (err) {
      // Configuration and network problems will not fix themselves on retry.
      if (err instanceof HotLensError) throw err;
      lastReason = err instanceof Error ? err.message : String(err);
      continue;
    }

    try {
      return validateExplanation(JSON.parse(extractJson(raw)));
    } catch (err) {
      lastReason = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    degraded: true,
    reason: `The model's answer could not be parsed after two attempts: ${lastReason}`,
    item: { title: input.title, platform: input.platform },
    hint:
      "The topic is still readable in the raw list output. Retry, or try a model with stricter JSON adherence (e.g. a newer model on the same endpoint).",
  };
}
