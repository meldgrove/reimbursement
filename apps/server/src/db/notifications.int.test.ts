// Wake-ups between the processes, and the status requests that wait for them.
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { uploads } from "./schema";
import { closeDb, getDb } from "./client";
import {
  announceChange,
  announceJob,
  listenForChanges,
  listenForJobs,
  stopHolding,
  subject,
  Wake,
  watch,
} from "./notifications";
import { atomic } from "./tx";
import { request } from "../test/helpers";
import { freshIntake, post, prepared, uploadFile, type Prepared } from "../test/intake";
import { markRetrying } from "../services/uploads";
import { runJobs } from "../worker";

/** Far longer than a notification takes, and than the database is asked again meanwhile. */
const LONG_MS = 20_000;

/** Whether `wake` was raised, rather than waited for in vain. */
async function raised(wake: Wake, ms = LONG_MS): Promise<boolean> {
  const started = performance.now();
  await wake.wait(ms);
  return performance.now() - started < ms - 50;
}

describe("Wake", () => {
  it("ends a wait when raised, before or during it, until cleared", async () => {
    const wake = new Wake();
    wake.raise();
    expect(await raised(wake)).toBe(true);
    wake.clear();
    expect(await raised(wake, 100)).toBe(false);
    setTimeout(() => wake.raise(), 20);
    expect(await raised(wake)).toBe(true);
  });
});

describe("notifications", () => {
  let listening: ReturnType<typeof listenForChanges>;
  beforeAll(async () => {
    listening = listenForChanges();
    await listening.ready;
  });
  afterAll(async () => {
    await listening.stop();
    await closeDb();
  });

  it("reach those who wait for the same record, once the transaction commits", async () => {
    await watch(subject("upload", "one"), async (wake) => {
      await watch(subject("upload", "two"), async (other) => {
        await atomic(async () => {
          announceChange("upload", "one");
          expect(await raised(wake, 200)).toBe(false);
        });
        expect(await raised(wake)).toBe(true);
        expect(await raised(other, 200)).toBe(false);
      });
    });
  });

  it("are not sent for a transaction that is rolled back", async () => {
    await watch(subject("claim", "one"), async (wake) => {
      await expect(
        atomic(async () => {
          announceChange("claim", "one");
          throw new Error("undone");
        }),
      ).rejects.toThrow("undone");
      expect(await raised(wake, 300)).toBe(false);
    });
  });

  it("wake the worker for a queued job", async () => {
    const wake = new Wake();
    const stop = listenForJobs(wake);
    try {
      // Connected: jobs queued before that may have been missed.
      expect(await raised(wake)).toBe(true);
      wake.clear();
      announceJob();
      expect(await raised(wake)).toBe(true);
    } finally {
      await stop();
    }
  });
});

describe("a listener stopped while it connects", () => {
  it("leaves no connection behind", async () => {
    const listeners = async () =>
      Number(
        (
          await getDb().execute<{ n: string }>(
            sql`select count(*) as n from pg_stat_activity where datname = current_database() and query like 'listen %'`,
          )
        ).rows[0]!.n,
      );
    const before = await listeners();
    for (let round = 0; round < 5; round += 1) await listenForJobs(new Wake())();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await listeners()).toBe(before);
  });
});

describe("a status request that may wait", () => {
  let listening: ReturnType<typeof listenForChanges>;
  let current: Prepared;
  beforeEach(async () => {
    await freshIntake();
    current = await prepared();
    listening = listenForChanges();
    await listening.ready;
    return () => listening.stop();
  });
  afterAll(closeDb);

  const status = (id: string, wait = true) =>
    request("GET", `/api/v1/public/forms/test/uploads/${id}`, {
      jar: current.jar,
      headers: { "x-draft-token": current.data.token, ...(wait ? { prefer: "wait=10" } : {}) },
    });

  it("answers at once without the header, and with it once the check is done", async () => {
    const { body: upload } = await uploadFile(current, { expenseId: crypto.randomUUID() });
    expect((await status(upload.id, false)).body.state).toBe("pending");
    // An ID in capitals is the same upload.
    const waiting = Promise.all([status(upload.id), status(upload.id.toUpperCase())]);
    await runJobs({ drain: true });
    for (const answer of await waiting) expect(answer.body).toMatchObject({ id: upload.id, state: "ready" });
  });

  it("checks again whether the participant may see it", async () => {
    const { body: upload } = await uploadFile(current, { expenseId: crypto.randomUUID() });
    const waiting = status(upload.id);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await getDb().delete(uploads).where(eq(uploads.id, upload.id));
    announceChange("upload", upload.id);
    expect((await waiting).status).toBe(404);
  });

  it("says at once that a check failed for now", async () => {
    const { body: upload } = await uploadFile(current, { expenseId: crypto.randomUUID() });
    await watch(subject("upload", upload.id), async (wake) => {
      await markRetrying(upload.id, "scanner_unavailable");
      expect(await raised(wake)).toBe(true);
    });
    const started = performance.now();
    const answer = (await status(upload.id)).body;
    expect(answer.state).toBe("pending");
    expect(answer.message).not.toBe("");
    expect(performance.now() - started).toBeLessThan(8_000);
  });

  it("answers with the status of now when the process stops", async () => {
    const { body: upload } = await uploadFile(current, { expenseId: crypto.randomUUID() });
    const waiting = status(upload.id);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const started = performance.now();
    stopHolding();
    expect((await waiting).body.state).toBe("pending");
    expect((await status(upload.id)).body.state).toBe("pending");
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it("follows a claim until Finance has it", async () => {
    const { claimId: id } = (await post(current)).body;
    const waiting = request("GET", `/api/v1/public/received/${id}`, {
      jar: current.jar,
      headers: { prefer: "wait=10" },
    });
    await runJobs({ drain: true });
    expect((await waiting).body).toMatchObject({ state: "delivered", final: true });
  });
});
