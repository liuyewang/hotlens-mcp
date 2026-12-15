import {
  handleInternalAcks, handleInternalClaims, handleInternalTasksGet,
  isAuthorized, MAX_BODY_BYTES,
} from "./internal-api";
import { HotlensTaskDO as TaskStore } from "./tasks-do";

type Env = Parameters<typeof handleInternalAcks>[1] & { TASK_MAX_ATTEMPTS?: number };
type State = ConstructorParameters<typeof TaskStore>[0] & {
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
};
interface TaskStub {
  fetch(request: Request): Promise<Response>;
}
export interface TaskNamespace {
  getByName(name: string): TaskStub;
}

// Both the scheduler and the HTTP consumer must address the same coordinator.
const coordinator = (ns: TaskNamespace) => ns.getByName("collection");
const enqueuePath = "/enqueue";
const slotPath = "/reserve-slot";

export async function reserveSlot(ns: TaskNamespace, slot: string): Promise<boolean> {
  const response = await coordinator(ns).fetch(new Request("https://tasks.local" + slotPath, {
    method: "POST", body: slot,
  }));
  if (!response.ok) throw new Error("Cannot reserve collection slot");
  return response.status === 201;
}

type NewTask = Parameters<TaskStore["createTask"]>[0];

export function schedulerTasks(ns: TaskNamespace): Pick<TaskStore, "createTask"> {
  const stub = coordinator(ns);
  return {
    async createTask(input) {
      const response = await stub.fetch(new Request("https://tasks.local" + enqueuePath, {
        method: "POST", body: JSON.stringify(input),
      }));
      if (!response.ok) throw new Error("Task enqueue failed");
      return await response.json() as Awaited<ReturnType<TaskStore["createTask"]>>;
    },
  };
}

function error(status: number, msg: string): Response {
  return Response.json({ error: true, status, msg }, { status });
}

export async function routeTaskRequest(request: Request, env: Env & { TASK_DO?: TaskNamespace }) {
  const path = new URL(request.url).pathname;
  const read = /^\/internal\/tasks(?:\/[A-Za-z0-9._:-]+)?$/.test(path);
  if (!read && path !== "/internal/claims" && path !== "/internal/acks") {
    return error(404, "Unknown internal route.");
  }
  if (request.method !== (read ? "GET" : "POST")) return error(405, "Method not allowed.");
  const secret = path === "/internal/acks" ? env.HOTLENS_INGEST_SECRET : env.HOTLENS_POLL_SECRET;
  if (!secret || !env.TASK_DO) return error(503, "Task service unavailable.");
  if (!isAuthorized(request, secret)) return error(401, "Unauthorized.");
  return coordinator(env.TASK_DO).fetch(request);
}

/** Worker entrypoint. Only the scheduled handler can send /enqueue to this object. */
export class HotlensTaskDO {
  private readonly tasks: TaskStore;
  constructor(private readonly state: State, private readonly env: Env) {
    this.tasks = new TaskStore(state, env);
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === slotPath) {
      const slot = await request.text();
      // Never retry paid calls automatically after a partial run. The next
      // chronological slot remains independent, even after a Worker restart.
      return this.state.blockConcurrencyWhile(async () => {
        const latest = await this.state.storage.get<string>("latest-slot");
        if (latest && slot <= latest) return new Response(null, { status: 204 });
        await this.state.storage.put("latest-slot", slot);
        return new Response(null, { status: 201 });
      });
    }
    if (path === enqueuePath) {
      const input = await request.json() as NewTask;
      return Response.json(await this.tasks.createTask(input, { terminal: input.source === "watch" }));
    }
    if (path === "/internal/claims") return handleInternalClaims(request, this.env, this.tasks);
    if (path === "/internal/acks") {
      // Buffer before serializing the R2 merge with claims and alarms. A slow
      // HTTP upload must not hold the object lock.
      if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return error(413, "Payload too large.");
      const body = await request.arrayBuffer();
      if (body.byteLength > MAX_BODY_BYTES) return error(413, "Payload too large.");
      const ack = new Request(request.url, { method: "POST", headers: request.headers, body });
      return this.state.blockConcurrencyWhile(() => handleInternalAcks(ack, this.env, this.tasks));
    }
    return handleInternalTasksGet(request, this.env, this.tasks);
  }

  // Cloudflare supplies alarm metadata, not the epoch injected by unit tests.
  alarm(): Promise<void> { return this.tasks.alarm(); }
}
