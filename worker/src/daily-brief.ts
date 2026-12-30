// Scheduled-only publisher. Never accepts public requests or calls a board provider.
import { SERVICE_BOARDS, parseServiceBoard, type ServiceBoardResponse } from "../../src/archive/fromService";
import { BRIEF_PLATFORMS, briefBoard, type BoardBrief } from "../../src/brief/enrich";
import { reviewAmounts, reviewNames, reviewWeiboMedia, reviewZhihu } from "../../src/brief/review";
import { HotLensError } from "../../src/errors";
import type { SnapshotBucket } from "./source-current-merge";

interface Env {
  HOTLENS_LLM_API_KEY: string;
  SNAPSHOTS: SnapshotBucket;
  BRIEFS: { get(key: string): Promise<string | null>; put(key: string, value: string): Promise<void> };
}
type SourceBoard = NonNullable<ServiceBoardResponse["data"]>;
type Snapshot = { category: string; run_id: string; boards: SourceBoard[] };
const createOnly = { onlyIf: { etagDoesNotMatch: "*" }, httpMetadata: { contentType: "application/json" } };

// Only known codes may cross the provider/storage boundary. Error messages,
// response bodies, URLs and thrown objects never enter receipts or logs.
const translationCodes = new Set([
  "LLM_HTTP_ERROR", "LLM_EMPTY_RESPONSE", "LLM_TIMEOUT", "LLM_UNREACHABLE",
  "BRIEF_INVALID_JSON", "BRIEF_INVALID_SHAPE", "BRIEF_NO_USABLE_ROWS",
]);

function failureCategory(stage: string, err: unknown) {
  switch (stage) {
    case "configuration": return "configuration";
    case "input": return "invalid_input";
    case "translate": return err instanceof HotLensError && translationCodes.has(err.code) ? err.code : "unexpected";
    case "validate": return "incomplete";
    case "review": return "unexpected";
    default: return err instanceof HotLensError && err.code === "BRIEF_CONFLICT" ? "conflict" : "storage";
  }
}

export async function publishMorningBrief(time: number, env: Env) {
  const iso = new Date(time).toISOString();
  if (iso.slice(11, 16) !== "01:10") throw new Error("Invalid brief configuration");
  const date = iso.slice(0, 10);
  const key = "brief:" + date;
  const run = "cloud-" + date + "-0800";
  const dir = "v2/briefs/" + date + "/";
  let stage = "configuration";
  let currentPlatform: string | null = null;
  let reserved = false;
  async function record(file: string, category: string) {
    const receipt = JSON.stringify({ run, finished_at: new Date().toISOString(), stage, platform: currentPlatform, category });
    try {
      await env.SNAPSHOTS.put(dir+file, receipt, createOnly);
    } catch {
      console.error("Brief receipt unavailable", receipt);
    }
    return receipt;
  }
  try {
    if (!env.HOTLENS_LLM_API_KEY?.trim() || Object.keys(SERVICE_BOARDS).length !== 4) {
      throw new Error("Invalid brief configuration");
    }
    stage = "lookup";
    if (await env.BRIEFS.get(key) !== null) return "already published";
    stage = "snapshot";
    const snapshot = await (await env.SNAPSHOTS.get("v2/snapshots/watch/" + run + ".json"))?.json() as Snapshot | undefined;
    stage = "input";
    if (snapshot?.run_id !== run || snapshot.category !== "watch" || !Array.isArray(snapshot.boards)) {
      throw new Error("Missing morning snapshot");
    }
    // Check all inputs before reserving spend. A merged snapshot can contain yesterday's entries.
    const inputs = Object.entries(SERVICE_BOARDS).map(([platform, hashid]) => {
      currentPlatform = platform;
      const matches = snapshot.boards.filter(b => b.hashid === hashid);
      const data = matches[0];
      const captured = Date.parse(data?.source_fetched_at ?? "");
      if (matches.length !== 1 || !Number.isFinite(captured) || captured < Date.parse(date+"T00:00:00Z") || captured > time) {
        throw new Error("Wrong capture for " + platform);
      }
      const items = parseServiceBoard(platform, { data }).slice(0, 20);
      if (items.some(row => !row.title.trim() || !/^https?:\/\//.test(row.url) || !row.source_fetched_at)) {
        throw new Error("Invalid input for " + platform);
      }
      return { platform, items, label: BRIEF_PLATFORMS.find(b => b.id === platform)!.label };
    });
    // This reservation intentionally survives errors. Never bill twice on redelivery.
    currentPlatform = null;
    stage = "reserve";
    const lock = await env.SNAPSHOTS.put(dir+"attempt.json", JSON.stringify({ run, scheduled: iso }), createOnly);
    if (!lock) return "already attempted";
    reserved = true;
    const model = "deepseek-chat";
    const boards: BoardBrief[] = [];
    for (const { platform, label, items } of inputs) {
      currentPlatform = platform;
      stage = "translate";
      const board = await briefBoard(platform, label, items, date, {
        model, baseUrl: "https://api.deepseek.com/v1", apiKey: env.HOTLENS_LLM_API_KEY,
      });
      stage = "validate";
      if (board.missing || board.items.length !== items.length) throw new Error("Incomplete translation");

      // Retain each complete reading before spending on the next board. These
      // private checkpoints are for manual recovery only, never auto-resumed.
      stage = "checkpoint";
      let saved;
      try {
        saved = await env.SNAPSHOTS.put(dir+"boards/"+platform+".json", JSON.stringify(board), createOnly);
      } catch {
        // An unavailable backup must not invalidate a complete in-memory board.
        console.warn("Brief checkpoint unavailable", await record("warnings/"+platform+".json", "storage"));
      }
      if (saved === null) throw new HotLensError("BRIEF_CONFLICT", "Board already exists");
      stage = "review";
      boards.push(board);
      console.info("Brief review", JSON.stringify({
        date, platform, rows: board.items.length, names: reviewNames(board.items),
        amounts: reviewAmounts(board.items, platform),
        media: platform === "weibo" ? reviewWeiboMedia(board.items) : undefined,
        zhihu: platform === "zhihu" ? reviewZhihu(board.items) : undefined,
      }));
    }
    currentPlatform = null;
    stage = "candidate";
    const payload = JSON.stringify({date, generated_at:new Date().toISOString(), model, boards});
    if (!await env.SNAPSHOTS.put(dir+"candidate.json", payload, createOnly)) {
      throw new HotLensError("BRIEF_CONFLICT", "Candidate already exists");
    }
    stage = "recheck";
    if (await env.BRIEFS.get(key) !== null) return "preserved published edition";
    stage = "publish";
    await env.BRIEFS.put(key, payload);
    return "published";
  } catch (err) {
    // A failed preflight must not obscure a later error after reservation.
    const file = reserved ? "failed.json" : "preflight-failed.json";
    const receipt = await record(file, failureCategory(stage, err));
    throw new Error("Morning brief failed: " + receipt);
  }
}

export default {
  async scheduled(controller: { scheduledTime: number; noRetry(): void }, env: Env) {
    controller.noRetry();
    console.info("Morning brief", await publishMorningBrief(controller.scheduledTime, env));
  },
};
