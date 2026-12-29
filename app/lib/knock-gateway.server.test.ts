import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationType, RefundStatus } from "~/db/schema";
import {
  ALL_SETTINGS,
  fakeKnock,
  seedKnockPrefix,
  TEST_PREFIX,
} from "~/test/fake-knock";
import { createTestDb } from "~/test/setup";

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
