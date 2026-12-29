import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "~/db/schema";
import type { KnockGateway } from "~/lib/knock-gateway.server";
import { ALL_SETTINGS, fakeKnock, seedKnockPrefix } from "~/test/fake-knock";
import { createTestKnockGateway } from "~/test/knock-gateway";
import { NOTIFICATION_EXAMPLES } from "~/test/notification-examples";
import { createTestDb, seedBaseData } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;
let gateway: ReturnType<typeof createTestKnockGateway>;
/** Used instead of `gateway` once a test sets it. */
let realGateway: KnockGateway | undefined;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

vi.mock("~/lib/knock-gateway.server", () => ({
  get knockGateway() {
    return realGateway ?? gateway;
  },
}));

import {
  countStuckNotifications,
  sendDueNotifications,
} from "./send-notifications.server";
import { approveRefundRequest } from "./refunds.server";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = new Date("2026-12-29T12:00:00Z").getTime();

/** Moves the clock to this long after the notification was saved. */
const setAge = (ms: number) => vi.setSystemTime(START + ms);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: START });
  vi.spyOn(console, "error").mockImplementation(() => {});
  testDb = createTestDb();
  gateway = createTestKnockGateway();
  realGateway = undefined;

  const base = seedBaseData(testDb);
  const admin = testDb
    .insert(schema.users)
    .values({
      name: "Grace",
      email: "grace@example.com",
      role: schema.UserRole.Admin,
    })
    .returning()
    .get();
  const purchase = testDb
    .insert(schema.purchases)
    .values({
      userId: base.user.id,
      courseId: base.course.id,
      amountPaid: 7900,
    })
    .returning()
    .get();
  const refund = testDb
    .insert(schema.refunds)
    .values({ purchaseId: purchase.id, reason: "Not the right level for me" })
    .returning()
    .get();

  // Saves one notification, for the student, without sending it.
  approveRefundRequest(refund.id, admin.id, 7900);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("retrying a notification that Knock doesn't accept", () => {
  /** Checks every minute for 26 hours. Returns the ages it was tried at. */
  async function recordTries() {
    const minutes: number[] = [];
    for (let minute = 0; minute <= 26 * 60; minute++) {
      setAge(minute * MINUTE);
      const before = gateway.sent.length;
      await sendDueNotifications();
      if (gateway.sent.length > before) minutes.push(minute);
    }
    return minutes;
  }

  it("tries every minute at first, slows down, and stops within 24 hours", async () => {
    gateway.behavior = "fail";

    const minutes = await recordTries();

    expect(minutes.slice(0, 11)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(minutes.slice(11, 23)).toEqual([
      15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 90, 120,
    ]);
    expect(minutes.at(-1)).toBe(23 * 60 + 30);
  });

  it("sends exactly the same thing every time", async () => {
    gateway.behavior = "fail";

    await sendDueNotifications();
    testDb
      .update(schema.users)
      .set({ name: "New", email: "new@example.com" })
      .where(eq(schema.users.id, gateway.sent[0].recipient.id))
      .run();
    await recordTries();

    // The idempotency key included, so Knock can ignore a repeat.
    const distinct = new Set(gateway.sent.map((sent) => JSON.stringify(sent)));
    expect(distinct.size).toBe(1);
  });

  it("sends Knock the same request after a deploy changes the links, sender and prefix", async () => {
    const { createKnockGateway } = await vi.importActual<
      typeof import("~/lib/knock-gateway.server")
    >("~/lib/knock-gateway.server");
    // A type that people can turn off, so that its request has that link too.
    testDb
      .update(schema.pendingNotifications)
      .set({
        ...NOTIFICATION_EXAMPLES[schema.NotificationType.RefundRequest][0],
        // It has been decided, which would stop this from being sent.
        refundId: null,
      })
      .run();
    seedKnockPrefix(testDb);
    const knock = fakeKnock();
    knock.behavior = "fail";
    realGateway = createKnockGateway(ALL_SETTINGS);
    await sendDueNotifications();

    testDb.update(schema.knockPrefix).set({ prefix: "new-prefix-" }).run();
    realGateway = createKnockGateway({
      ...ALL_SETTINGS,
      APP_URL: "https://new.cadence.test",
      EMAIL_FROM_ADDRESS: "new@cadence.test",
      EMAIL_REPLY_TO: "new-support@cadence.test",
      EMAIL_TEST_ADDRESS: "new-inbox@cadence.test",
      TURN_OFF_LINK_SECRET: "another-secret-of-32-characters!",
    });
    knock.behavior = "accept";
    setAge(HOUR);
    await sendDueNotifications();

    expect(knock.requests).toHaveLength(2);
    const [first, retry] = knock.requests;
    // As text, because the order may matter to Knock too.
    expect(JSON.stringify(retry.body)).toBe(JSON.stringify(first.body));
    expect(retry.url).toBe(first.url);
    expect(retry.headers.get("idempotency-key")).toBe(
      first.headers.get("idempotency-key")
    );
    expect(countStuckNotifications()).toEqual({ waiting: 0, failed: 0 });

    const logged = inspect(vi.mocked(console.error).mock.calls);
    expect(logged).toContain("Could not send");
    expect(logged).not.toContain("turn-off-emails");
  });

  it("doesn't log the request if saving it fails, and sends nothing", async () => {
    const save = "UPDATE OF payload ON pending_notifications";
    testDb.run(
      `CREATE TRIGGER refuse_payload BEFORE ${save} BEGIN SELECT RAISE(ABORT, 'disk full'); END`
    );
    gateway.prepare = () => ({ link: "/turn-off-emails/secret" });

    await sendDueNotifications();

    expect(gateway.sent).toEqual([]);
    const logged = inspect(vi.mocked(console.error).mock.calls);
    expect(logged).toContain("Could not send");
    expect(logged).not.toContain("turn-off-emails");
  });

  it("logs each failure, and logs once when it gives up", async () => {
    gateway.behavior = "fail";

    const tries = (await recordTries()).length;

    const logged = vi.mocked(console.error).mock.calls;
    expect(logged).toHaveLength(tries + 1);
    expect(logged[0]).toEqual([
      expect.stringContaining("Could not send refund_decision notification"),
      new Error("Knock is down"),
    ]);
    expect(logged.at(-1)?.[0]).toContain(
      "Gave up on refund_decision notification"
    );
  });

  it("sends it as soon as the server is back after being down for hours", async () => {
    gateway.behavior = "fail";
    await sendDueNotifications();

    gateway.behavior = "accept";
    setAge(5 * HOUR);
    await sendDueNotifications();

    expect(gateway.sent).toHaveLength(2);
  });
});

describe("a notification the server was down for a whole day for", () => {
  it("is sent when the server is back", async () => {
    setAge(DAY + HOUR);
    await sendDueNotifications();

    expect(gateway.sent).toHaveLength(1);
    expect(countStuckNotifications()).toEqual({ waiting: 0, failed: 0 });
  });

  it("fails for good if its one try fails", async () => {
    gateway.behavior = "fail";
    setAge(DAY + HOUR);
    await sendDueNotifications();
    expect(countStuckNotifications()).toEqual({ waiting: 0, failed: 1 });

    setAge(DAY + 3 * HOUR);
    await sendDueNotifications();
    expect(gateway.sent).toHaveLength(1);
  });

  it("is not tried again if it was tried before the server went down", async () => {
    gateway.behavior = "fail";
    await sendDueNotifications();

    setAge(DAY + HOUR);
    await sendDueNotifications();

    expect(gateway.sent).toHaveLength(1);
    expect(countStuckNotifications()).toEqual({ waiting: 0, failed: 1 });
  });
});

describe("a send that is still going", () => {
  /** Starts a send that ends only when told to. */
  function startSlowSend() {
    let fail = () => {};
    const send = vi.spyOn(gateway, "send").mockImplementation(
      (notification) =>
        new Promise((_resolve, reject) => {
          gateway.sent.push(notification);
          fail = () => reject(new Error("Timed out"));
        })
    );
    const finished = sendDueNotifications();
    return {
      async failNow() {
        send.mockRestore();
        fail();
        await finished;
      },
    };
  }

  it("is never sent a second time alongside, however long it takes", async () => {
    startSlowSend();

    setAge(3 * HOUR);
    await sendDueNotifications();

    expect(gateway.sent).toHaveLength(1);
  });

  it("is not sent alongside by a reloaded copy of the code either", async () => {
    startSlowSend();

    vi.resetModules();
    const reloaded = await import("./send-notifications.server");
    setAge(3 * HOUR);
    await reloaded.sendDueNotifications();

    expect(gateway.sent).toHaveLength(1);
  });

  it("is not given up on until it has failed", async () => {
    setAge(DAY + HOUR);
    const slow = startSlowSend();

    await sendDueNotifications();
    expect(countStuckNotifications()).toEqual({ waiting: 1, failed: 0 });

    await slow.failNow();
    expect(countStuckNotifications()).toEqual({ waiting: 0, failed: 1 });
  });

  it("is tried again once it has failed", async () => {
    const slow = startSlowSend();
    setAge(3 * HOUR);
    await slow.failNow();

    await sendDueNotifications();

    expect(gateway.sent).toHaveLength(2);
  });
});

describe("a notification that failed for good", () => {
  it("is kept for 7 days, then deleted", async () => {
    gateway.behavior = "fail";
    setAge(DAY);
    await sendDueNotifications();

    setAge(8 * DAY - MINUTE);
    await sendDueNotifications();
    expect(countStuckNotifications()).toEqual({ waiting: 0, failed: 1 });

    setAge(8 * DAY);
    await sendDueNotifications();
    expect(countStuckNotifications()).toEqual({ waiting: 0, failed: 0 });
    expect(gateway.sent).toHaveLength(1);
  });
});
