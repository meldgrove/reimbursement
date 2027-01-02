import type pg from "pg";
import { sql } from "drizzle-orm";
import { logger } from "../logger";
import { connectClient, getDb } from "./client";
import { onCommit } from "./tx";

/**
 * Wake-ups between the processes, through PostgreSQL's LISTEN and NOTIFY: the
 * worker starts a job as soon as it is queued, and a request that waits for an
 * upload's check or a claim's outcome answers as soon as it is there.
 *
 * They only save waiting. Nothing relies on one arriving: the worker and the
 * waiting requests also look into the database every second or two, as a
 * notification can be missed (a lost connection, a transaction pooler such as
 * PgBouncer in front of PostgreSQL, a worker of an earlier version).
 *
 * An announcement made in a transaction goes out after it commits, on its own:
 * nobody waits for it, and one that fails cannot undo what was recorded, such
 * as the result of an email the provider already has. Payloads hold record IDs
 * only.
 */
const JOBS = "reimbursement_jobs";
const CHANGES = "reimbursement_changes";

export type Subject = "upload" | "claim";
export const subject = (kind: Subject, id: string) => `${kind}:${id}`;

function announce(channel: string, payload = "") {
  onCommit(() => {
    getDb()
      .execute(sql`select pg_notify(${channel}, ${payload})`)
      .catch((error: unknown) => logger.warn({ err: error }, "announcement failed"));
  });
}

/** A job was queued. */
export function announceJob() {
  announce(JOBS);
}

/** The state of an upload or a claim changed. */
export function announceChange(kind: Subject, id: string) {
  announce(CHANGES, subject(kind, id));
}

/** A flag one waits for: raised before the wait began, it ends the wait at once. */
export class Wake {
  private raised = false;
  private end: (() => void) | undefined;

  raise() {
    this.raised = true;
    this.end?.();
  }

  /** Forgets earlier raises: call it before looking for what they announce. */
  clear() {
    this.raised = false;
  }

  /** Waits until raised, at most `ms`. */
  async wait(ms: number): Promise<void> {
    if (this.raised || ms <= 0) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.end = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    this.end = undefined;
  }
}

const FIRST_RECONNECT_MS = 1_000;
const LONGEST_RECONNECT_MS = 30_000;

/**
 * A connection of its own that listens on one channel (the pool's connections
 * change hands), and connects again when it is lost. `heard` gets each
 * payload, and null when notifications may have been missed.
 */
class Listener {
  private client: pg.Client | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private delay = FIRST_RECONNECT_MS;
  private stopped = false;

  constructor(
    private readonly channel: string,
    private readonly heard: (payload: string | null) => void,
  ) {}

  /** The first connection is made, or has failed and is tried again in the background. */
  async start(): Promise<void> {
    let client: pg.Client | undefined;
    let lost = false;
    const reconnect = (error?: unknown) => {
      if (lost) return;
      lost = true;
      if (this.client === client) this.client = undefined;
      void client?.end().catch(() => undefined);
      if (this.stopped) return;
      logger.warn({ err: error, retry_in: this.delay / 1000 }, "notification listener lost its connection");
      this.timer = setTimeout(() => void this.start(), this.delay);
      this.delay = Math.min(this.delay * 2, LONGEST_RECONNECT_MS);
    };
    try {
      client = await connectClient();
      client.on("error", reconnect);
      client.on("end", () => reconnect());
      if (this.stopped) {
        await client.end().catch(() => undefined);
        return;
      }
      // Known to stop() before it listens.
      this.client = client;
      client.on("notification", (message) => this.heard(message.payload ?? ""));
      await client.query(`listen ${this.channel}`);
    } catch (error) {
      reconnect(error);
      return;
    }
    if (this.stopped || lost) return;
    this.delay = FIRST_RECONNECT_MS;
    this.heard(null);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    const client = this.client;
    this.client = undefined;
    await client?.end().catch(() => undefined);
  }
}

/** Raises `wake` whenever a job is queued, until the returned function is called. */
export function listenForJobs(wake: Wake): () => Promise<void> {
  const listener = new Listener(JOBS, () => wake.raise());
  void listener.start();
  return () => listener.stop();
}

const waiting = new Map<string, Set<Wake>>();
let holding = true;

/** Ends every wait for a change, and the later ones at once: the process stops. */
export function stopHolding() {
  holding = false;
  for (const wakes of waiting.values()) for (const wake of wakes) wake.raise();
}

/** Whether waits for a change may begin (not while the process stops). */
export function mayHold(): boolean {
  return holding;
}

/** Hears changes of uploads and claims for `watch` from `ready` until `stop` is called. */
export function listenForChanges(): { ready: Promise<void>; stop: () => Promise<void> } {
  holding = true;
  const listener = new Listener(CHANGES, (payload) => {
    const affected = payload === null ? [...waiting.values()] : [waiting.get(payload) ?? new Set<Wake>()];
    for (const wakes of affected) for (const wake of wakes) wake.raise();
  });
  return { ready: listener.start(), stop: () => listener.stop() };
}

/** Runs `use` with a flag that is raised whenever the upload or claim changes. */
export async function watch<T>(key: string, use: (wake: Wake) => Promise<T>): Promise<T> {
  const wake = new Wake();
  const wakes = waiting.get(key) ?? new Set<Wake>();
  waiting.set(key, wakes.add(wake));
  try {
    return await use(wake);
  } finally {
    wakes.delete(wake);
    if (wakes.size === 0 && waiting.get(key) === wakes) waiting.delete(key);
  }
}
