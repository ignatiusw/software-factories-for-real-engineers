import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "~/db/schema";
import { setCurrentUserId } from "~/lib/session";
import { createTestDb, seedBaseData } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import { refundRequestPath } from "~/lib/refund-links";
import AdminRefunds, { action, loader } from "./admin.refunds";

const PAGE_URL = "http://localhost/admin/refunds";

let base: ReturnType<typeof seedBaseData>;
let adminId: number;
let otherAdminId: number;
let refundId: number;

async function requestAs(
  userId: number | null,
  form?: Record<string, string>,
  path = "/admin/refunds"
) {
  const url = new URL(path, PAGE_URL);
  const headers = new Headers();
  if (userId !== null) {
    const setCookie = await setCurrentUserId(new Request(PAGE_URL), userId);
    headers.set("Cookie", setCookie.split(";")[0]);
  }
  return new Request(url, {
    headers,
    ...(form && { method: "POST", body: new URLSearchParams(form) }),
  });
}

function routeArgs(request: Request) {
  return {
    request,
    url: new URL(request.url),
    params: {},
    pattern: "/admin/refunds" as const,
    context: {} as never,
  };
}

const load = async (userId: number | null) =>
  loader(routeArgs(await requestAs(userId)));

const follow = async (userId: number | null, path: string) =>
  loader(routeArgs(await requestAs(userId, undefined, path)));

/** The page's text, as someone following the link reads it. */
async function readPage(userId: number, path: string) {
  const loaderData = await follow(userId, path);
  const Stub = createRoutesStub([
    { id: "refunds", path: "/admin/refunds", Component: AdminRefunds as never },
  ]);
  const html = renderToString(
    createElement(Stub, {
      initialEntries: [path],
      hydrationData: { loaderData: { refunds: loaderData } },
    })
  );
  return html
    .replace(/<[^>]*>/g, "")
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"');
}

const decide = async (userId: number | null, form: Record<string, string>) =>
  action(routeArgs(await requestAs(userId, form)));

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  testDb = createTestDb();
  base = seedBaseData(testDb);
  adminId = testDb
    .insert(schema.users)
    .values({
      name: "admin",
      email: "admin@example.com",
      role: schema.UserRole.Admin,
    })
    .returning()
    .get().id;
  otherAdminId = testDb
    .insert(schema.users)
    .values({
      name: "Grace",
      email: "grace@example.com",
      role: schema.UserRole.Admin,
    })
    .returning()
    .get().id;
  const purchase = testDb
    .insert(schema.purchases)
    .values({
      userId: base.user.id,
      courseId: base.course.id,
      amountPaid: 7900,
    })
    .returning()
    .get();
  refundId = testDb
    .insert(schema.refunds)
    .values({ purchaseId: purchase.id, reason: "Not the right level for me" })
    .returning()
    .get().id;
});

describe("who can decide refund requests", () => {
  const nonAdmins = [
    { who: "the course's instructor", id: () => base.instructor.id, status: 403 },
    { who: "the student", id: () => base.user.id, status: 403 },
    { who: "a signed-out visitor", id: () => null, status: 401 },
  ];

  it.each(nonAdmins)("refuses $who", async ({ id, status }) => {
    const refused = { init: { status } };

    await expect(load(id())).rejects.toMatchObject(refused);
    await expect(
      decide(id(), {
        intent: "approve",
        refundId: String(refundId),
        amount: "79",
      })
    ).rejects.toMatchObject(refused);
    await expect(
      decide(id(), {
        intent: "decline",
        refundId: String(refundId),
        declineReason: "Please try module two first",
      })
    ).rejects.toMatchObject(refused);

    // Still pending, so none of those attempts decided it.
    expect((await load(adminId)).requests.map((row) => row.id)).toEqual([
      refundId,
    ]);
  });

  it("lets an admin approve", async () => {
    expect(
      await decide(adminId, {
        intent: "approve",
        refundId: String(refundId),
        amount: "49.99",
      })
    ).toEqual({ success: "Refund request approved." });
    expect((await load(adminId)).requests).toEqual([]);
  });

  it("lets an admin decline", async () => {
    expect(
      await decide(adminId, {
        intent: "decline",
        refundId: String(refundId),
        declineReason: "Please try module two first",
      })
    ).toEqual({ success: "Refund request declined." });
    expect((await load(adminId)).requests).toEqual([]);
  });
});

describe("following a link to a refund request", () => {
  it("points the page at a pending request", async () => {
    const page = await follow(adminId, refundRequestPath(refundId));

    expect(page.linkedRequest).toEqual({ status: "pending", id: refundId });
    expect(page.requests.map((row) => row.id)).toEqual([refundId]);
  });

  describe("that has been decided", () => {
    beforeEach(() => {
      vi.useFakeTimers({
        toFake: ["Date"],
        now: new Date("2026-12-29T12:00:00Z"),
      });
      return () => vi.useRealTimers();
    });

    const approve = () =>
      decide(adminId, {
        intent: "approve",
        refundId: String(refundId),
        amount: "49",
      });
    const decline = () =>
      decide(adminId, {
        intent: "decline",
        refundId: String(refundId),
        declineReason: "Please try module two first",
      });

    it("says who approved it and how much was refunded", async () => {
      await approve();
      const path = refundRequestPath(refundId);

      expect(await readPage(otherAdminId, path)).toContain(
        "admin approved Test User's refund request for Test Course on Dec 29. $49.00 was refunded."
      );
      expect(await readPage(adminId, path)).toContain(
        "You approved Test User's refund request for Test Course on Dec 29. $49.00 was refunded."
      );
    });

    it("says who declined it and why", async () => {
      await decline();
      const path = refundRequestPath(refundId);

      expect(await readPage(otherAdminId, path)).toContain(
        "admin declined Test User's refund request for Test Course on Dec 29. Reason: Please try module two first"
      );
      expect(await readPage(adminId, path)).toContain(
        "You declined Test User's refund request for Test Course on Dec 29. Reason: Please try module two first"
      );
    });

    it("says nothing without a link", async () => {
      await approve();

      expect((await load(otherAdminId)).linkedRequest).toBeNull();
      expect(await readPage(otherAdminId, "/admin/refunds")).not.toContain(
        "approved"
      );
    });
  });

  it.each(["", "abc", "0", "-1", "1.5", "1; DROP TABLE refunds", "999999"])(
    "shows the normal page for the ID %j",
    async (id) => {
      const page = await follow(
        adminId,
        `/admin/refunds?request=${encodeURIComponent(id)}`
      );

      expect(page.linkedRequest).toBeNull();
      expect(page.requests.map((row) => row.id)).toEqual([refundId]);
    }
  );

  it.each([
    { who: "an instructor", id: () => base.instructor.id, status: 403 },
    { who: "the student", id: () => base.user.id, status: 403 },
    { who: "a signed-out visitor", id: () => null, status: 401 },
  ])("still refuses $who", async ({ id, status }) => {
    await expect(
      follow(id(), refundRequestPath(refundId))
    ).rejects.toMatchObject({ init: { status } });
  });
});
