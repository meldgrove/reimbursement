import { afterEach, expect, it, vi } from "vitest";
import { pollUpload } from "./form-api";

afterEach(() => vi.unstubAllGlobals());

const context = { config: { text: {} }, token: "token", slug: "demo" };
const ready = { state: "ready", message: "", pages: 1 };

/** A server that answers a status request when the test says so. */
function slowServer() {
  const requests: Array<{ waits: boolean; answer: (body: unknown, status?: number) => void }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((resolve) =>
          requests.push({
            waits: new Headers(init.headers).get("prefer") === "wait=10",
            answer: (body, status = 200) => resolve(new Response(JSON.stringify(body), { status })),
          }),
        ),
    ),
  );
  return requests;
}

it("lets the server keep at most three status requests, so uploads find a connection", async () => {
  const requests = slowServer();
  const polls = ["a", "b", "c", "d"].map((id) => pollUpload(context, { id }));
  expect(requests.map((request) => request.waits)).toEqual([true, true, true, false]);
  for (const request of requests) request.answer(ready);
  await Promise.all(polls);
  const next = pollUpload(context, { id: "e" });
  expect(requests[4]!.waits).toBe(true);
  requests[4]!.answer(ready);
  expect((await next).state).toBe("ready");
});

it("counts the time the server kept a request as part of the pause, but not after a failure", async () => {
  const requests = slowServer();
  const now = vi.spyOn(performance, "now");
  let time = 0;
  now.mockImplementation(() => time);
  const pauses: number[] = [];
  const poll = pollUpload(context, { id: "a" }, undefined, async (ms) => void pauses.push(ms));
  time += 10_000;
  requests[0]!.answer({ state: "pending", message: "" });
  await vi.waitFor(() => expect(requests).toHaveLength(2));
  expect(pauses[0]).toBe(0);
  time += 10_000;
  requests[1]!.answer({}, 503);
  await vi.waitFor(() => expect(requests).toHaveLength(3));
  expect(pauses[1]).toBeGreaterThanOrEqual(2_800);
  requests[2]!.answer(ready);
  await poll;
  now.mockRestore();
});
