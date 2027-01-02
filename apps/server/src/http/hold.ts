import type { Context } from "hono";
import { mayHold, subject, watch, type Subject } from "../db/notifications";
import type { AppEnv } from "./env";

/**
 * Status requests that wait for the answer. A page that asks with
 * `Prefer: wait=<seconds>` (RFC 7240) gets its answer once the status is
 * final, or after that time as it is then. Without the header, or while many
 * requests wait already, the answer comes at once and the page asks again
 * later.
 */

/** The longest wait: well within the page's 15 second deadline and the usual proxy timeouts. */
export const LONGEST_WAIT_SECONDS = 10;
/** Without a notification, a waiting request looks again after this long, then with growing pauses. */
export const RECHECK_MS = 2_000;
/** Requests of this process that may wait at the same time. */
export const MAX_HELD = 100;

let held = 0;

function preferredWait(c: Context<AppEnv>): number {
  const match = /(?:^|[,;\s])wait=(\d{1,4})(?:$|[,;\s])/i.exec(c.req.header("prefer") ?? "");
  return match ? Math.min(Number(match[1]), LONGEST_WAIT_SECONDS) : 0;
}

/**
 * Answers with what `read` returns, once `final` accepts it or the request's
 * wait is over. `read` runs again after every change, with every check it
 * makes of the participant; no database connection is held in between.
 */
export async function hold<T>(
  c: Context<AppEnv>,
  of: { kind: Subject; id: string },
  read: () => Promise<T>,
  final: (value: T) => boolean,
): Promise<T> {
  const end = performance.now() + preferredWait(c) * 1000;
  if (end <= performance.now() || held >= MAX_HELD) return read();
  held += 1;
  try {
    // Watching begins before the first read, so no change falls in between.
    return await watch(subject(of.kind, of.id), async (wake) => {
      const { signal } = c.req.raw;
      const gone = () => wake.raise();
      signal.addEventListener("abort", gone, { once: true });
      try {
        for (let pause = RECHECK_MS; ; pause *= 1.5) {
          wake.clear();
          const value = await read();
          const left = end - performance.now();
          const over = () => signal.aborted || !mayHold();
          if (final(value) || left <= 0 || over()) return value;
          await wake.wait(Math.min(left, pause));
          if (over()) return value;
        }
      } finally {
        signal.removeEventListener("abort", gone);
      }
    });
  } finally {
    held -= 1;
  }
}
