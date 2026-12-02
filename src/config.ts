export interface LlmConfig {
  apiKey: string | undefined;
  baseUrl: string;
  model: string;
}

export interface AppConfig {
  llm: LlmConfig;
  cacheTtlMs: number;
  requestTimeoutMs: number;
  /** Paid aggregator. Optional: without it the three aggregator-only platforms are absent. */
  tophubKey: string | undefined;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadConfig(): AppConfig {
  return {
    llm: {
      apiKey: process.env.HOTLENS_LLM_API_KEY?.trim() || undefined,
      baseUrl:
        process.env.HOTLENS_LLM_BASE_URL?.trim().replace(/\/+$/, "") ||
        "https://api.openai.com/v1",
      model: process.env.HOTLENS_LLM_MODEL?.trim() || "gpt-4o-mini",
    },
    cacheTtlMs: envInt("HOTLENS_CACHE_TTL_SECONDS", 300) * 1000,
    requestTimeoutMs: envInt("HOTLENS_REQUEST_TIMEOUT_MS", 8000),
    // Accept both the public MCP-style name and the vendor's own variable name.
    tophubKey:
      process.env.HOTLENS_TOPHUB_KEY?.trim() ||
      process.env.tophub_data_key?.trim() ||
      undefined,
  };
}
