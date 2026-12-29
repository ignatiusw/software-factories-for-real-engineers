import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fetchFeedAccess, SessionChangedError } from "./feed-access";

const feed = {
  knockUserId: "12",
  token: "token",
  publicKey: "pk_test_fake",
  feedChannelId: "channel",
};

const answerWith = (answer: Response) =>
  vi.stubGlobal("fetch", async () => answer);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("gives what the bell needs, or null if Knock isn't set up", async () => {
  answerWith(Response.json({ userId: 12, feed }));
  expect(await fetchFeedAccess(12)).toEqual(feed);

  answerWith(Response.json({ userId: 12, feed: null }));
  expect(await fetchFeedAccess(12)).toBeNull();
});

it.each([
  { who: "someone else", answer: () => Response.json({ userId: 13, feed }) },
  { who: "nobody", answer: () => new Response(null, { status: 401 }) },
])("says so when $who is signed in now", async ({ answer }) => {
  answerWith(answer());

  await expect(fetchFeedAccess(12)).rejects.toThrow(SessionChangedError);
});

it("fails after 10 seconds without an answer", async () => {
  // Like the real one, never settles until it is aborted.
  vi.stubGlobal(
    "fetch",
    (_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError"))
        );
      })
  );
  let failed = false;
  fetchFeedAccess(12).catch(() => {
    failed = true;
  });

  await vi.advanceTimersByTimeAsync(9_900);
  expect(failed).toBe(false);

  await vi.advanceTimersByTimeAsync(200);
  expect(failed).toBe(true);
});
