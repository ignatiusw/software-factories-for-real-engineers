import { vi } from "vitest";
import { z } from "zod";
import * as schema from "~/db/schema";
import type { createTestDb } from "~/test/setup";

/** Every setting, as it would be on a developer's machine. */
export const ALL_SETTINGS = {
  NODE_ENV: "development",
  KNOCK_API_KEY: "sk_test_fake",
  KNOCK_PUBLIC_API_KEY: "pk_test_fake",
  KNOCK_FEED_CHANNEL_ID: "11111111-1111-4111-8111-111111111111",
  KNOCK_SIGNING_KEY: "-----BEGIN PRIVATE KEY-----\nfake",
  EMAIL_FROM_ADDRESS: "notifications@mail.cadence.test",
  EMAIL_REPLY_TO: "support@cadence.test",
  APP_URL: "https://cadence.test",
  TURN_OFF_LINK_SECRET: "0123456789abcdef0123456789abcdef",
};

export const TEST_PREFIX = "a1b2c3d4-";

/** Gives the test database a prefix, as the seed script does. */
export function seedKnockPrefix(testDb: ReturnType<typeof createTestDb>) {
  testDb.insert(schema.knockPrefix).values({ prefix: TEST_PREFIX }).run();
}

const preferencesSchema = z.object({
  __persistence_strategy__: z.enum(["merge", "replace"]).default("replace"),
  workflows: z.record(z.unknown()),
});

const triggerSchema = z.object({
  recipients: z.array(z.object({ id: z.string(), email: z.string() })),
  data: z.record(z.unknown()),
});

/**
 * Stands in for Knock's API, for tests of the real gateway. Replaces `fetch`,
 * so nothing leaves the machine. Undo it with `vi.unstubAllGlobals()`.
 */
export function fakeKnock() {
  const requests: { url: string; headers: Headers; body: unknown }[] = [];

  const knock = {
    requests,
    behavior: "accept" as "accept" | "fail" | "stall",
    /** The IDs of the rows that a search finds, page by page. */
    pages: [[]] as string[][],
    /** Rows that Knock accepts a change to but leaves as they are. */
    skippedRowIds: "",
    /**
     * What each person Knock has seen chose, by their ID and then by workflow.
     * Knock's docs don't say what it does about anyone else. This answers 404,
     * the harder case.
     */
    choices: new Map<string, Record<string, unknown>>(),
    /** What the only request triggered. */
    get trigger() {
      if (requests.length !== 1) {
        throw new Error(`Expected 1 request, got ${requests.length}`);
      }
      const [{ url, headers, body }] = requests;
      const workflow = /\/v1\/workflows\/([^/]+)\/trigger$/.exec(url)?.[1];
      if (!workflow) throw new Error(`Not a trigger: ${url}`);
      return { workflow, headers, body, ...triggerSchema.parse(body) };
    },
  };

  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit) => {
    requests.push({
      url: String(input),
      headers: new Headers(init.headers),
      body: init.body ? JSON.parse(String(init.body)) : null,
    });

    if (knock.behavior === "fail") {
      return Response.json(
        { code: "internal", message: "Knock is down", status: 500 },
        { status: 500 }
      );
    }
    if (knock.behavior === "stall") {
      // The headers arrive and the body never does. Like the real `fetch`,
      // reading it fails once the request is aborted.
      const body = new ReadableStream({
        start(controller) {
          init.signal?.addEventListener("abort", () =>
            controller.error(new DOMException("Aborted", "AbortError"))
          );
        },
      });
      return new Response(body, {
        headers: { "content-type": "application/json" },
      });
    }
    const { pathname, searchParams } = new URL(String(input));
    if (pathname === "/v1/messages") {
      const page = Number(searchParams.get("after") ?? 0);
      const isLast = page === knock.pages.length - 1;
      return Response.json({
        items: knock.pages[page].map((id) => ({ __typename: "Message", id })),
        page_info: {
          __typename: "PageInfo",
          page_size: 50,
          after: isLast ? null : String(page + 1),
        },
      });
    }
    if (pathname.startsWith("/v1/messages/batch/")) {
      return Response.json([], {
        headers: knock.skippedRowIds
          ? { "x-ratelimited-message_ids": knock.skippedRowIds }
          : {},
      });
    }
    const [, userId, isPreferences] =
      /^\/v1\/users\/([^/]+)(\/preferences\/default)?$/.exec(pathname) ?? [];
    if (userId && !isPreferences) {
      knock.choices.set(userId, knock.choices.get(userId) ?? {});
      return Response.json({ __typename: "User", id: userId });
    }
    if (userId) {
      const saved = knock.choices.get(userId);
      if (!saved) {
        return Response.json(
          { code: "resource_missing", message: "Not found", status: 404 },
          { status: 404 }
        );
      }
      if (init.method?.toUpperCase() === "PUT") {
        const change = preferencesSchema.parse(JSON.parse(String(init.body)));
        // Knock merges deeper than this, but we only ever set one thing.
        knock.choices.set(userId, {
          ...(change.__persistence_strategy__ === "merge" && saved),
          ...change.workflows,
        });
      }
      return Response.json({
        id: "default",
        workflows: knock.choices.get(userId),
      });
    }
    if (pathname.endsWith("/cancel"))
      return new Response(null, { status: 204 });
    return Response.json({ workflow_run_id: "run_1" });
  });

  return knock;
}
