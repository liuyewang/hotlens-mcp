import type { AppConfig } from "../config.js";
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

  const raw = await chatJson(config.llm, [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: buildUserPrompt(input) },
  ]);

  return validateExplanation(JSON.parse(extractJson(raw)));
}
