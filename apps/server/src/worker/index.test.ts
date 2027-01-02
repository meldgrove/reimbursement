// The worker's loop stops before the next job when a stop arrives during maintenance.
import { expect, it, vi } from "vitest";

let stopping = false;
const runOne = vi.fn(async () => false);

vi.mock("../services/jobs", () => ({ reclaimStaleJobs: vi.fn(async () => 0), runOne }));
vi.mock("../services/evidence", () => ({
  // The stop signal arrives while maintenance runs.
  reconcileUnmatched: vi.fn(async () => {
    stopping = true;
  }),
}));
vi.mock("../services/retention", () => ({
  cleanup: vi.fn(async () => ({ failures: 0, unresolved_near_expiry: 0 })),
}));
vi.mock("../services/storage", () => ({ writeHeartbeat: vi.fn() }));

it("starts no job after a stop that arrived during maintenance", async () => {
  const { runJobs } = await import("./index");
  await runJobs({}, () => stopping);
  expect(runOne).not.toHaveBeenCalled();
});

it("looks for the next job as soon as one is queued", async () => {
  const { runJobs } = await import("./index");
  const { Wake } = await import("../db/notifications");
  const wake = new Wake();
  let rounds = 0;
  runOne.mockImplementation(async () => {
    rounds += 1;
    // Queued while this round looks for a job and finds none: the wait after it ends at once.
    wake.raise();
    return false;
  });
  const wait = vi.spyOn(globalThis, "setTimeout");
  await runJobs({}, () => rounds >= 20, wake);
  expect(rounds).toBe(20);
  expect(wait).not.toHaveBeenCalled();
});
