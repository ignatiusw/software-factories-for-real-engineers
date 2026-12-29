import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ALL_SETTINGS, seedKnockPrefix, TEST_PREFIX } from "~/test/fake-knock";
import { readWorkflow, workflowKeys } from "~/test/knock-files";
import { createTestDb } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import { checkArrivals } from "./knock-arrivals";

const EMAIL_CHANNEL_ID = "22222222-2222-4222-8222-222222222222";

const triggerSchema = z.object({
  recipients: z
    .array(z.object({ id: z.string(), email: z.string() }))
    .length(1),
  data: z.record(z.unknown()),
});

type Message = {
  recipientId: string;
  workflow: string;
  channel: "in-app-feed" | "resend";
  appearsAt: number;
};

/**
 * Stands in for Knock's Development environment. Runs the workflows in knock/:
 * each channel step makes a message, and a batch step holds up those after it.
 * Statuses are as #28 found them and as Knock documents them:
 * https://docs.knock.app/send-notifications/message-statuses
 */
function fakeDevelopment() {
  const messages: Message[] = [];
  const development = {
    triggers: [] as { workflow: string; body: z.infer<typeof triggerSchema> }[],
    calls: [] as string[],
    deleted: [] as string[],
    waitMs: 30_000,
    emailStatus: "not_sent",
    /** Refuses to trigger these, as it does if they were never pushed. */
    notPushed: [] as string[],
    /** Leaves out what this matches. */
    loses: (_message: Message) => false,
    /** How many of the next looks for messages fail. */
    failedLooks: 0,
    deleteFails: false,
  };

  const refuse = (status: number, code: string) =>
    Response.json({ code, message: code, status }, { status });

  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit) => {
    const { pathname } = new URL(String(input));
    development.calls.push(`${init.method?.toUpperCase()} ${pathname}`);

    const workflow = /^\/v1\/workflows\/([^/]+)\/trigger$/.exec(pathname)?.[1];
    if (workflow) {
      const body = triggerSchema.parse(JSON.parse(String(init.body)));
      development.triggers.push({ workflow, body });
      if (development.notPushed.includes(workflow))
        return refuse(404, "workflow_missing");

      let appearsAt = Date.now() + 1_000;
      for (const step of readWorkflow(workflow).steps) {
        if (step.type === "batch") appearsAt += development.waitMs;
        if (step.type !== "channel") continue;
        const message = {
          recipientId: body.recipients[0].id,
          workflow,
          channel: z.enum(["in-app-feed", "resend"]).parse(step.channel_key),
          appearsAt,
        };
        if (!development.loses(message)) messages.push(message);
      }
      return Response.json({ workflow_run_id: `run_${workflow}` });
    }

    const [, userId, rest] =
      /^\/v1\/users\/([^/]+)(\/messages)?$/.exec(pathname) ?? [];
    if (userId && rest) {
      if (development.failedLooks > 0) {
        development.failedLooks--;
        return refuse(429, "rate_limited");
      }
      const visible = messages.filter(
        ({ recipientId, appearsAt }) =>
          recipientId === userId && appearsAt <= Date.now()
      );
      // Knock adds a new person in the background.
      if (visible.length === 0) return refuse(404, "resource_missing");
      return Response.json({
        items: visible.map(({ workflow, channel }, index) => ({
          __typename: "Message",
          id: `message_${index}`,
          channel_id:
            channel === "in-app-feed"
              ? ALL_SETTINGS.KNOCK_FEED_CHANNEL_ID
              : EMAIL_CHANNEL_ID,
          status:
            channel === "in-app-feed" ? "delivered" : development.emailStatus,
          source: { __typename: "Source", key: workflow, categories: [] },
        })),
        page_info: { __typename: "PageInfo", page_size: 50, after: null },
      });
    }
    if (userId && init.method?.toUpperCase() === "DELETE") {
      if (development.deleteFails) return refuse(500, "internal");
      development.deleted.push(userId);
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request: ${init.method} ${pathname}`);
  });

  return development;
}

let development: ReturnType<typeof fakeDevelopment>;

beforeEach(() => {
  vi.useFakeTimers();
  testDb = createTestDb();
  development = fakeDevelopment();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Runs the whole check on a fake clock. */
async function runCheck(
  env: Record<string, string | undefined> = ALL_SETTINGS
) {
  const lines: string[] = [];
  const start = Date.now();
  let seconds = 0;
  const check = checkArrivals(env, (line) => lines.push(line)).finally(() => {
    seconds = (Date.now() - start) / 1000;
  });
  // Claims any rejection now, before the clock moves.
  const outcome = check.then(
    (arrived) => ({ arrived, error: null }),
    (error: unknown) => ({ arrived: null, error: String(error) })
  );
  await vi.runAllTimersAsync();
  return { ...(await outcome), seconds, lines };
}

const lineFor = (lines: string[], workflow: string) => {
  const found = lines.filter((line) => line.includes(` ${workflow}:`));
  expect(found).toHaveLength(1);
  return found[0];
};

describe("checking that each type arrives", () => {
  beforeEach(() => seedKnockPrefix(testDb));

  it("sends every workflow once, together, and finds them after one wait", async () => {
    const { arrived, seconds, lines } = await runCheck();

    expect(arrived).toBe(true);
    expect(seconds).toBeGreaterThan(30);
    expect(seconds).toBeLessThan(40);
    expect(development.triggers.map(({ workflow }) => workflow).sort()).toEqual(
      workflowKeys()
    );
    for (const workflow of workflowKeys()) {
      expect(lineFor(lines, workflow)).toMatch(/^ARRIVED/);
    }
  });

  it("looks for a bell row and an email, except where a type has only one", async () => {
    const { lines } = await runCheck();

    const placesFor = (workflow: string) => {
      const line = lineFor(lines, workflow);
      return [line.includes("bell row"), line.includes("email")];
    };
    expect(placesFor("new-question")).toEqual([true, true]);
    expect(placesFor("new-reply")).toEqual([true, true]);
    expect(placesFor("refund-request")).toEqual([true, true]);
    expect(placesFor("refund-decision")).toEqual([true, true]);
    expect(placesFor("seat-claimed")).toEqual([true, false]);
    expect(placesFor("refund-receipt")).toEqual([false, true]);
  });

  it.each(["not_sent", "sent", "delivered"])(
    "counts an email that is %s as arrived",
    async (status) => {
      development.emailStatus = status;
      expect((await runCheck()).arrived).toBe(true);
    }
  );

  it("says that Sandbox mode kept emails from Resend", async () => {
    const { lines } = await runCheck();
    expect(lineFor(lines, "new-reply")).toContain("Sandbox mode");
  });

  it.each([
    { workflow: "new-reply", channel: "resend", missing: "email" },
    { workflow: "seat-claimed", channel: "in-app-feed", missing: "bell row" },
  ])(
    "fails within about a minute if the $missing of $workflow never comes",
    async ({ workflow, channel, missing }) => {
      development.loses = (message) =>
        message.workflow === workflow && message.channel === channel;

      const { arrived, seconds, lines } = await runCheck();

      expect(arrived).toBe(false);
      expect(seconds).toBeLessThan(70);
      expect(lineFor(lines, workflow)).toMatch(
        new RegExp(`^MISSING.*${missing} not found`)
      );
      expect(lines.filter((line) => line.startsWith("ARRIVED"))).toHaveLength(
        5
      );
    }
  );

  it.each(["undelivered", "bounced", "queued", "delivery_attempted"])(
    "fails, and gives the status, if emails end as %s",
    async (status) => {
      development.emailStatus = status;

      const { arrived, lines } = await runCheck();

      expect(arrived).toBe(false);
      expect(lineFor(lines, "refund-receipt")).toMatch(/^MISSING/);
      expect(lineFor(lines, "refund-receipt")).toContain(status);
      expect(lineFor(lines, "seat-claimed")).toMatch(/^ARRIVED/);
    }
  );

  it("still checks the others when Knock refuses one", async () => {
    development.notPushed = ["new-question"];

    const { arrived, seconds, lines } = await runCheck();

    expect(arrived).toBe(false);
    expect(seconds).toBeLessThan(40);
    expect(lineFor(lines, "new-question")).toMatch(
      /^MISSING.*workflow_missing/
    );
    expect(lines.filter((line) => line.startsWith("ARRIVED"))).toHaveLength(5);
  });

  it("doesn't wait if Knock refuses them all", async () => {
    development.notPushed = workflowKeys();

    const { arrived, seconds } = await runCheck();

    expect(arrived).toBe(false);
    expect(seconds).toBeLessThan(5);
  });

  it("carries on if a look fails", async () => {
    development.failedLooks = 3;
    expect((await runCheck()).arrived).toBe(true);
  });

  it("says why if every look fails", async () => {
    development.failedLooks = Infinity;

    const { arrived, lines } = await runCheck();

    expect(arrived).toBe(false);
    expect(lines.join("\n")).toContain("rate_limited");
  });
});

describe("keeping away from real people", () => {
  beforeEach(() => seedKnockPrefix(testDb));

  it("sends to one made-up person, new each time, with this database's prefix", async () => {
    await runCheck();
    await runCheck();

    const ids = new Set(
      development.triggers.map(({ body }) => body.recipients[0].id)
    );
    expect(ids.size).toBe(2);
    for (const id of ids) {
      // Cadence's own IDs are never negative.
      expect(id).toMatch(new RegExp(`^${TEST_PREFIX}-\\d+$`));
    }
  });

  it("puts the prefix on every other ID", async () => {
    await runCheck();

    const ids = development.triggers.flatMap(({ body }) =>
      Object.entries(body.data).filter(([name]) => name.endsWith("_id"))
    );
    expect(ids).toHaveLength(10);
    for (const [, id] of ids) {
      expect(id).toMatch(new RegExp(`^${TEST_PREFIX}-\\d+$`));
    }
  });

  it.each([
    { set: undefined, address: "delivered@resend.dev" },
    { set: "me@example.com", address: "me@example.com" },
  ])("emails only $address", async ({ set, address }) => {
    await runCheck({ ...ALL_SETTINGS, EMAIL_TEST_ADDRESS: set });

    expect(
      new Set(development.triggers.map(({ body }) => body.recipients[0].email))
    ).toEqual(new Set([address]));
  });

  it("deletes the made-up person last, even after a failure", async () => {
    development.loses = () => true;

    await runCheck();

    const id = development.triggers[0].body.recipients[0].id;
    expect(development.deleted).toEqual([id]);
    expect(development.calls.at(-1)).toBe(`DELETE /v1/users/${id}`);
  });

  it("says who to delete by hand if Knock won't", async () => {
    development.deleteFails = true;

    const { arrived, lines } = await runCheck();

    expect(arrived).toBe(true);
    expect(lines.join("\n")).toContain(
      development.triggers[0].body.recipients[0].id
    );
  });
});

describe("refusing to run", () => {
  it.each([
    { why: "without keys", env: { NODE_ENV: "development" }, says: "keys" },
    {
      why: "with a key missing",
      env: { ...ALL_SETTINGS, KNOCK_SIGNING_KEY: "" },
      says: "KNOCK_SIGNING_KEY is missing",
    },
    {
      why: "in production",
      env: { ...ALL_SETTINGS, NODE_ENV: "production" },
      says: "Production",
    },
    {
      why: "with a key that isn't a test key",
      env: { ...ALL_SETTINGS, KNOCK_API_KEY: "sk_oops" },
      says: "Development",
    },
  ])("$why", async ({ env, says }) => {
    seedKnockPrefix(testDb);

    const { error } = await runCheck(env);

    expect(error).toContain(says);
    expect(error).not.toContain("sk_");
    expect(development.calls).toEqual([]);
  });

  it("on a database without a prefix", async () => {
    const { error } = await runCheck();

    expect(error).toContain("npm run db:seed");
    expect(development.calls).toEqual([]);
  });
});
