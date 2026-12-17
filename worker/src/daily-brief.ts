// Scheduled-only publisher. Never accepts public requests or calls a board provider.
import { SERVICE_BOARDS, parseServiceBoard, type ServiceBoardResponse } from "../../src/archive/fromService";
import { BRIEF_PLATFORMS, briefBoard, type BoardBrief } from "../../src/brief/enrich";
import { reviewAmounts, reviewNames, reviewWeiboMedia, reviewZhihu } from "../../src/brief/review";
import type { SnapshotBucket } from "./source-current-merge";

interface Env {
  HOTLENS_LLM_API_KEY: string;
  SNAPSHOTS: SnapshotBucket;
  BRIEFS: { get(key: string): Promise<string | null>; put(key: string, value: string): Promise<void> };
}
type SourceBoard = NonNullable<ServiceBoardResponse["data"]>;
type Snapshot = { category: string; run_id: string; boards: SourceBoard[] };
const createOnly = { onlyIf: { etagDoesNotMatch: "*" }, httpMetadata: { contentType: "application/json" } };

export async function publishMorningBrief(time: number, env: Env) {
  const iso = new Date(time).toISOString();
  if (iso.slice(11, 16) !== "01:10" || !env.HOTLENS_LLM_API_KEY?.trim()) throw new Error("Invalid brief configuration");
  const date = iso.slice(0, 10);
  const key = "brief:" + date;
  if (await env.BRIEFS.get(key) !== null) return "already published";
  const run = "cloud-" + date + "-0800";
  const dir = "v2/briefs/" + date + "/";
  const snapshot = await (await env.SNAPSHOTS.get("v2/snapshots/watch/" + run + ".json"))?.json() as Snapshot | undefined;
  if (snapshot?.run_id !== run || snapshot.category !== "watch" || !Array.isArray(snapshot.boards)) {
    throw new Error("Missing morning snapshot");
  }
  // Check all inputs before reserving spend. A merged snapshot can contain yesterday's entries.
  const inputs = Object.entries(SERVICE_BOARDS).map(([platform, hashid]) => {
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
  const lock = await env.SNAPSHOTS.put(dir+"attempt.json", JSON.stringify({ run, scheduled: iso }), createOnly);
  if (!lock) return "already attempted";
  const model = "deepseek-chat";
  const boards: BoardBrief[] = [];
  for (const { platform, label, items } of inputs) {
    let board: BoardBrief;
    try {
      board = await briefBoard(platform, label, items, date, {
        model, baseUrl: "https://api.deepseek.com/v1", apiKey: env.HOTLENS_LLM_API_KEY,
      });
    } catch {
      // Provider errors may contain request details. Never forward them to logs.
      throw new Error("Translation failed for " + platform);
    }
    if (board.missing || board.items.length !== items.length) throw new Error("Incomplete translation for " + platform);
    boards.push(board);
    console.info("Brief review", JSON.stringify({
      date, platform, rows: board.items.length, names: reviewNames(board.items),
      amounts: reviewAmounts(board.items, platform),
      media: platform === "weibo" ? reviewWeiboMedia(board.items) : undefined,
      zhihu: platform === "zhihu" ? reviewZhihu(board.items) : undefined,
    }));
  }
  const payload = JSON.stringify({date, generated_at:new Date().toISOString(), model, boards});
  if (!await env.SNAPSHOTS.put(dir+"candidate.json", payload, createOnly)) throw new Error("Candidate already exists");
  if (await env.BRIEFS.get(key) !== null) return "preserved published edition";
  await env.BRIEFS.put(key, payload);
  return "published";
}

export default {
  async scheduled(controller: { scheduledTime: number }, env: Env) {
    console.info("Morning brief", await publishMorningBrief(controller.scheduledTime, env));
  },
};
