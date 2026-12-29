import Knock from "@knocklabs/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { failSlowLoads } from "./feed-timeout";

const PAGE = {
  entries: [],
  meta: { total_count: 0, unread_count: 0, unseen_count: 0 },
  page_info: { before: null, after: null, page_size: 50 },
};

/** Knock's own feed. `answers` holds the requests still waiting, oldest first. */
function openFeed() {
  const answers: ((response: Response) => void)[] = [];
  vi.stubGlobal("fetch", () => new Promise((resolve) => answers.push(resolve)));
  const knock = new Knock("pk_test_fake");
  knock.authenticate({ id: "12" }, "token", {
    identificationStrategy: "skip",
  });
  const feed = knock.feeds.initialize("11111111-1111-4111-8111-111111111111");
  return { feed, answers, status: () => feed.getState().networkStatus };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("fails a load after 10 seconds, and lets it be tried again", async () => {
  const { feed, answers, status } = openFeed();
  failSlowLoads(feed.store);

  void feed.fetch();
  await vi.advanceTimersByTimeAsync(9_900);
  expect(status()).toBe("loading");
  await vi.advanceTimersByTimeAsync(200);
  expect(status()).toBe("error");

  void feed.fetch();
  await vi.advanceTimersByTimeAsync(0);
  expect(answers).toHaveLength(2);
  answers[1](Response.json(PAGE));
  await vi.advanceTimersByTimeAsync(0);
  expect(status()).toBe("ready");
});

it("counts a load that had already started", async () => {
  const { feed, status } = openFeed();
  void feed.fetch();
  failSlowLoads(feed.store);

  await vi.advanceTimersByTimeAsync(10_100);

  expect(status()).toBe("error");
});

it("leaves a load that finishes alone, and gives the next its own 10 seconds", async () => {
  const { feed, answers, status } = openFeed();
  failSlowLoads(feed.store);

  void feed.fetch();
  await vi.advanceTimersByTimeAsync(6_000);
  answers[0](Response.json(PAGE));
  await vi.advanceTimersByTimeAsync(0);
  expect(status()).toBe("ready");

  void feed.fetch();
  await vi.advanceTimersByTimeAsync(6_000);
  expect(status()).toBe("loading");
});

it("stops when told to", async () => {
  const { feed, status } = openFeed();
  const stop = failSlowLoads(feed.store);
  void feed.fetch();

  stop();
  await vi.advanceTimersByTimeAsync(20_000);

  expect(status()).toBe("loading");
  expect(vi.getTimerCount()).toBe(0);
});
