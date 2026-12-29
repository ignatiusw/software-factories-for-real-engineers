import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationType, RefundStatus } from "~/db/schema";
import {
  ALL_SETTINGS,
  fakeKnock,
  seedKnockPrefix,
  TEST_PREFIX,
} from "~/test/fake-knock";
import { NOTIFICATION_EXAMPLES } from "~/test/notification-examples";
import { createTestDb } from "~/test/setup";
import { createTurnOffLinks } from "~/lib/turn-off-links.server";

let testDb: ReturnType<typeof createTestDb>;
let knock: ReturnType<typeof fakeKnock>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import {
  checkKnockSetup,
  createKnockGateway,
  type OutgoingNotification,
  type RowSearch,
} from "./knock-gateway.server";

const KNOCK_KEYS = [
  "KNOCK_API_KEY",
  "KNOCK_PUBLIC_API_KEY",
  "KNOCK_FEED_CHANNEL_ID",
  "KNOCK_SIGNING_KEY",
];
const OTHER_SETTINGS = [
  "EMAIL_FROM_ADDRESS",
  "EMAIL_REPLY_TO",
  "APP_URL",
  "TURN_OFF_LINK_SECRET",
];

const production = { ...ALL_SETTINGS, NODE_ENV: "production" };

const notification: OutgoingNotification = {
  type: NotificationType.RefundDecision,
  idempotencyKey: "4f0c7a52-0000-4000-8000-000000000000",
  recipient: { id: 12, email: "maya@example.com" },
  data: {
    refundRequestId: 7,
    studentName: "Maya",
    courseTitle: "TypeScript Basics",
    decision: RefundStatus.Approved,
    amountRefunded: "$49.00",
    declineReason: null,
    accessNote: "Your access to the course has now ended.",
  },
};

function startupError(env: Record<string, string | undefined>) {
  try {
    createKnockGateway(env);
  } catch (error) {
    return String(error);
  }
  throw new Error("It started.");
}

beforeEach(() => {
  testDb = createTestDb();
  knock = fakeKnock();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("which settings the app starts with", () => {
  it.each([
    { env: { NODE_ENV: "development" } },
    { env: { NODE_ENV: "development", KNOCK_API_KEY: " " } },
    { env: { NODE_ENV: "development", APP_URL: "http://localhost:5173" } },
  ])("logs notifications without any Knock key: $env", async ({ env }) => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await createKnockGateway(env).send(notification);

    expect(log).toHaveBeenCalledOnce();
    expect(knock.requests).toEqual([]);
  });

  it.each([
    { type: NotificationType.NewReply, hasLink: true },
    { type: NotificationType.RefundRequest, hasLink: true },
    { type: NotificationType.RefundReceipt, hasLink: false },
  ])("logs a turn-off link that can be tried: $type", async (example) => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await createKnockGateway({ NODE_ENV: "development" }).send({
      ...notification,
      ...NOTIFICATION_EXAMPLES[example.type][0],
    });

    const [, token] =
      /\/turn-off-emails\/(\S+)/.exec(String(log.mock.calls[0])) ?? [];
    expect(token ? createTurnOffLinks(null).read(token) : null).toEqual(
      example.hasLink ? { userId: 12, type: example.type } : null
    );
  });

  it("uses Knock with all of them", async () => {
    seedKnockPrefix(testDb);

    await createKnockGateway(ALL_SETTINGS).send(notification);

    expect(knock.trigger.headers.get("authorization")).toBe(
      "Bearer sk_test_fake"
    );
  });

  it.each([...KNOCK_KEYS, ...OTHER_SETTINGS])(
    "refuses to start with only %s missing, and names it",
    (name) => {
      const error = startupError({ ...ALL_SETTINGS, [name]: undefined });

      expect(error).toContain(`${name} is missing`);
      expect(error.match(/is missing/g)).toHaveLength(1);
    }
  );

  it("names everything missing in production", () => {
    const error = startupError({ NODE_ENV: "production" });

    for (const name of [...KNOCK_KEYS, ...OTHER_SETTINGS]) {
      expect(error).toContain(`${name} is missing`);
    }
  });

  it.each([
    "KNOCK_SIGNING_KEY",
    "EMAIL_FROM_ADDRESS",
    "EMAIL_REPLY_TO",
    "APP_URL",
    "TURN_OFF_LINK_SECRET",
    "EMAIL_TEST_ADDRESS",
  ])("refuses a malformed %s without printing it", (name) => {
    const error = startupError({ ...ALL_SETTINGS, [name]: "oops-secret" });

    expect(error).toContain(name);
    expect(error).not.toContain("oops-secret");
  });
});

describe("the web address in links", () => {
  const insecure = { APP_URL: "http://cadence.test" };

  it("must start with https:// in production", () => {
    expect(startupError({ ...production, ...insecure })).toMatch(
      /APP_URL .*https:\/\//
    );
    expect(() => createKnockGateway(production)).not.toThrow();
  });

  it("can start with http:// elsewhere", () => {
    expect(() =>
      createKnockGateway({ ...ALL_SETTINGS, ...insecure })
    ).not.toThrow();
  });
});

describe("keeping local databases apart", () => {
  it("puts the prefix on every ID", async () => {
    seedKnockPrefix(testDb);

    await createKnockGateway(ALL_SETTINGS).send(notification);

    expect(knock.trigger.recipients[0].id).toBe(`${TEST_PREFIX}12`);
    expect(knock.trigger.data.refund_request_id).toBe(`${TEST_PREFIX}7`);
  });

  it("has no prefix in production", async () => {
    await createKnockGateway(production).send(notification);

    expect(knock.trigger.recipients[0].id).toBe("12");
    expect(knock.trigger.data.refund_request_id).toBe("7");
  });

  it("refuses a local database that was never seeded with one", async () => {
    expect(() => checkKnockSetup(ALL_SETTINGS)).toThrow("npm run db:seed");
    await expect(
      createKnockGateway(ALL_SETTINGS).send(notification)
    ).rejects.toThrow("npm run db:seed");
    expect(knock.requests).toEqual([]);
  });

  it("refuses a seeded database in production", async () => {
    seedKnockPrefix(testDb);

    expect(() => checkKnockSetup(production)).toThrow("seed");
    await expect(
      createKnockGateway(production).send(notification)
    ).rejects.toThrow("seed");
    expect(knock.requests).toEqual([]);
  });

  it("needs none without Knock keys", () => {
    expect(() => checkKnockSetup({ NODE_ENV: "development" })).not.toThrow();
  });
});

describe("who emails go to", () => {
  const sentTo = async (env: Record<string, string>) => {
    if (env.NODE_ENV !== "production") seedKnockPrefix(testDb);
    await createKnockGateway(env).send(notification);
    return knock.trigger.recipients.map((recipient) => recipient.email);
  };

  it.each(["development", "test", ""])(
    "is Resend's test address when NODE_ENV is %j",
    async (NODE_ENV) => {
      expect(await sentTo({ ...ALL_SETTINGS, NODE_ENV })).toEqual([
        "delivered@resend.dev",
      ]);
      expect(JSON.stringify(knock.trigger.body)).not.toContain(
        "maya@example.com"
      );
    }
  );

  it("is your own address if you set one", async () => {
    expect(
      await sentTo({ ...ALL_SETTINGS, EMAIL_TEST_ADDRESS: "me@example.com" })
    ).toEqual(["me@example.com"]);
  });

  it("is the real address in production, whatever the test address is", async () => {
    expect(
      await sentTo({ ...production, EMAIL_TEST_ADDRESS: "me@example.com" })
    ).toEqual(["maya@example.com"]);
  });
});

describe("calling Knock", () => {
  beforeEach(() => seedKnockPrefix(testDb));

  it("sends the saved idempotency key, and never an actor", async () => {
    await createKnockGateway(ALL_SETTINGS).send(notification);

    expect(knock.trigger.headers.get("idempotency-key")).toBe(
      notification.idempotencyKey
    );
    expect(knock.trigger.body).not.toHaveProperty("actor");
  });

  it("fails after one request when Knock refuses", async () => {
    knock.behavior = "fail";

    await expect(
      createKnockGateway(ALL_SETTINGS).send(notification)
    ).rejects.toThrow();

    expect(knock.requests).toHaveLength(1);
  });

  it("gives up after 10 seconds, even if an answer has started", async () => {
    vi.useFakeTimers();
    knock.behavior = "stall";
    let failed = false;
    const sending = createKnockGateway(ALL_SETTINGS)
      .send(notification)
      .catch(() => {
        failed = true;
      });

    await vi.advanceTimersByTimeAsync(9_900);
    expect(failed).toBe(false);

    await vi.advanceTimersByTimeAsync(200);
    await sending;
    expect(failed).toBe(true);
    expect(knock.requests).toHaveLength(1);
  });
});

describe("finding and changing bell rows", () => {
  const search: RowSearch = {
    workflow: "refund-request",
    idName: "refund_request_id",
    id: 7,
  };

  beforeEach(() => seedKnockPrefix(testDb));

  it("finds rows on every page by the prefixed ID, in the bell only", async () => {
    knock.pages = [["row_1", "row_2"], ["row_3"]];

    expect(await createKnockGateway(ALL_SETTINGS).findRows(search)).toEqual([
      "row_1",
      "row_2",
      "row_3",
    ]);

    expect(knock.requests).toHaveLength(2);
    for (const { url } of knock.requests) {
      const { pathname, searchParams } = new URL(url);
      expect(pathname).toBe("/v1/messages");
      expect(JSON.parse(searchParams.get("trigger_data") ?? "")).toEqual({
        refund_request_id: `${TEST_PREFIX}7`,
      });
      expect(searchParams.get("source")).toBe("refund-request");
      expect(searchParams.get("channel_id")).toBe(
        ALL_SETTINGS.KNOCK_FEED_CHANNEL_ID
      );
    }
  });

  const changes = () =>
    knock.requests.map(({ url, body }) => ({
      path: new URL(url).pathname,
      body,
    }));

  it("marks rows as seen, then as read", async () => {
    await createKnockGateway(ALL_SETTINGS).markRowsAsRead(["row_1", "row_2"]);

    const body = { message_ids: ["row_1", "row_2"] };
    expect(changes()).toEqual([
      { path: "/v1/messages/batch/seen", body },
      { path: "/v1/messages/batch/read", body },
    ]);
  });

  it("archives rows, at most 50 at a time", async () => {
    const rowIds = Array.from({ length: 51 }, (_, index) => `row_${index}`);

    await createKnockGateway(ALL_SETTINGS).archiveRows(rowIds);

    const path = "/v1/messages/batch/archived";
    expect(changes()).toEqual([
      { path, body: { message_ids: rowIds.slice(0, 50) } },
      { path, body: { message_ids: ["row_50"] } },
    ]);
  });

  it("cancels waiting emails by the prefixed ID", async () => {
    await createKnockGateway(ALL_SETTINGS).cancelEmails({
      workflow: "new-reply",
      id: 31,
    });

    expect(changes()).toEqual([
      {
        path: "/v1/workflows/new-reply/cancel",
        body: { cancellation_key: `${TEST_PREFIX}31` },
      },
    ]);
  });

  it("changes at most 50 rows at a time", async () => {
    const rowIds = Array.from({ length: 51 }, (_, index) => `row_${index}`);

    await createKnockGateway(ALL_SETTINGS).markRowsAsRead(rowIds);

    const first = { message_ids: rowIds.slice(0, 50) };
    const rest = { message_ids: ["row_50"] };
    expect(changes()).toEqual([
      { path: "/v1/messages/batch/seen", body: first },
      { path: "/v1/messages/batch/read", body: first },
      { path: "/v1/messages/batch/seen", body: rest },
      { path: "/v1/messages/batch/read", body: rest },
    ]);
  });

  it("fails if Knock accepts the call but skips a row", async () => {
    knock.skippedRowIds = "row_2";

    await expect(
      createKnockGateway(ALL_SETTINGS).markRowsAsRead(["row_1", "row_2"])
    ).rejects.toThrow("row_2");
  });

  it("fails after one request when Knock refuses", async () => {
    knock.behavior = "fail";
    const gateway = createKnockGateway(ALL_SETTINGS);

    await expect(gateway.findRows(search)).rejects.toThrow();
    expect(knock.requests).toHaveLength(1);

    await expect(gateway.markRowsAsRead(["row_1"])).rejects.toThrow();
    expect(knock.requests).toHaveLength(2);

    await expect(gateway.archiveRows(["row_1"])).rejects.toThrow();
    expect(knock.requests).toHaveLength(3);

    await expect(
      gateway.cancelEmails({ workflow: "new-reply", id: 31 })
    ).rejects.toThrow();
    expect(knock.requests).toHaveLength(4);
  });

  it("does nothing without Knock keys", async () => {
    const gateway = createKnockGateway({ NODE_ENV: "development" });

    expect(await gateway.findRows(search)).toEqual([]);
    await gateway.markRowsAsRead(["row_1"]);
    await gateway.archiveRows(["row_1"]);
    await gateway.cancelEmails({ workflow: "new-reply", id: 31 });
    expect(knock.requests).toEqual([]);
  });
});

describe("email choices", () => {
  const MAYA = `${TEST_PREFIX}12`;
  const allOn = {
    [NotificationType.NewReply]: true,
    [NotificationType.NewQuestion]: true,
    [NotificationType.RefundRequest]: true,
  };
  const emailOff = { channel_types: { email: false } };

  beforeEach(() => seedKnockPrefix(testDb));

  it("are all on for someone Knock has never seen, without adding them", async () => {
    expect(await createKnockGateway(ALL_SETTINGS).getEmailChoices(12)).toEqual(
      allOn
    );
    expect(knock.choices.size).toBe(0);
  });

  it("are on unless Knock says the email is off", async () => {
    knock.choices.set(MAYA, {
      "new-reply": emailOff,
      // About the bell, not the email.
      "new-question": { channel_types: { in_app_feed: false } },
      "refund-request": false,
    });

    expect(await createKnockGateway(ALL_SETTINGS).getEmailChoices(12)).toEqual({
      [NotificationType.NewReply]: false,
      [NotificationType.NewQuestion]: true,
      [NotificationType.RefundRequest]: false,
    });
  });

  it("change one at a time, by email only, and can change back", async () => {
    const gateway = createKnockGateway(ALL_SETTINGS);
    knock.choices.set(MAYA, { "refund-request": emailOff });

    await gateway.setEmailChoice(12, NotificationType.NewReply, false);

    expect(knock.choices.get(MAYA)).toEqual({
      "refund-request": emailOff,
      "new-reply": emailOff,
    });

    await gateway.setEmailChoice(12, NotificationType.RefundRequest, true);

    expect(await gateway.getEmailChoices(12)).toEqual({
      ...allOn,
      [NotificationType.NewReply]: false,
    });
  });

  it("can be changed by someone Knock has never seen", async () => {
    const gateway = createKnockGateway(ALL_SETTINGS);

    await gateway.setEmailChoice(12, NotificationType.NewReply, false);

    expect(await gateway.getEmailChoices(12)).toEqual({
      ...allOn,
      [NotificationType.NewReply]: false,
    });
  });

  it("fail after one request when Knock refuses", async () => {
    knock.behavior = "fail";
    const gateway = createKnockGateway(ALL_SETTINGS);

    await expect(gateway.getEmailChoices(12)).rejects.toThrow();
    expect(knock.requests).toHaveLength(1);

    await expect(
      gateway.setEmailChoice(12, NotificationType.NewReply, false)
    ).rejects.toThrow();
    expect(knock.requests).toHaveLength(2);
  });

  it("are all on without Knock keys, and changing one only logs it", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const gateway = createKnockGateway({ NODE_ENV: "development" });

    await gateway.setEmailChoice(12, NotificationType.NewReply, false);

    expect(log).toHaveBeenCalledOnce();
    expect(await gateway.getEmailChoices(12)).toEqual(allOn);
    expect(knock.requests).toEqual([]);
  });
});
