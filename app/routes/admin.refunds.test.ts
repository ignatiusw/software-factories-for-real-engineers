import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import * as schema from "~/db/schema";
import { setCurrentUserId } from "~/lib/session";
import { createTestKnockGateway } from "~/test/knock-gateway";
import { createTestDb, seedBaseData } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;
let gateway: ReturnType<typeof createTestKnockGateway>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

vi.mock("~/lib/knock-gateway.server", () => ({
  get knockGateway() {
    return gateway;
  },
}));

import { sendDueNotifications } from "~/lib/notifications.server";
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
  gateway = createTestKnockGateway();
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

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("who can decide refund requests", () => {
  const nonAdmins = [
    {
      who: "the course's instructor",
      id: () => base.instructor.id,
      status: 403,
    },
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

it("gives a request's dates in the same time zone everywhere", async () => {
  // Still Dec 28 in Los Angeles.
  testDb
    .update(schema.refunds)
    .set({ requestedAt: "2026-12-29T02:00:00.000Z" })
    .run();
  vi.stubEnv("TZ", "America/Los_Angeles");
  expect(new Date("2026-12-29T02:00:00Z").getDate()).toBe(28);

  expect(await readPage(adminId, "/admin/refunds")).toContain(
    "Requested Dec 29, 2026"
  );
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

    it("gives the same date whatever time zone the page is drawn in", async () => {
      // Still Dec 28 in Los Angeles.
      vi.setSystemTime("2026-12-29T02:00:00Z");
      vi.stubEnv("TZ", "America/Los_Angeles");
      expect(new Date().getDate()).toBe(28);
      await decline();

      expect(
        await readPage(otherAdminId, refundRequestPath(refundId))
      ).toContain("on Dec 29.");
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

const approve = (amount = "50") =>
  decide(adminId, { intent: "approve", refundId: String(refundId), amount });

const decline = () =>
  decide(adminId, {
    intent: "decline",
    refundId: String(refundId),
    declineReason: "Please try module two first",
  });

// Long enough for a kept notification to be due again.
const HOUR = 3_600_000;

async function sendAgainLater() {
  vi.setSystemTime(Date.now() + HOUR);
  await sendDueNotifications();
}

const pendingIds = async () =>
  (await load(adminId)).requests.map((row) => row.id);

describe("notifying the student of a decision", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends the student who asked one notification when approved", async () => {
    await approve();

    await vi.waitFor(() => expect(gateway.sent).toHaveLength(1));
    expect(gateway.sent[0]).toEqual({
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
      recipient: { id: base.user.id, email: "test@example.com" },
      type: "refund_decision",
      data: {
        refundRequestId: refundId,
        studentName: "Test User",
        courseTitle: "Test Course",
        decision: "approved",
        amountRefunded: "$50.00",
        declineReason: null,
        accessNote: "Your access to the course has now ended.",
      },
    });
  });

  it("gives the admin's reason when declined", async () => {
    await decline();

    await vi.waitFor(() => expect(gateway.sent).toHaveLength(1));
    expect(gateway.sent[0]).toMatchObject({
      recipient: { id: base.user.id },
      data: {
        decision: "declined",
        amountRefunded: null,
        declineReason: "Please try module two first",
        accessNote: "Your access to the course has not changed.",
      },
    });
  });

  it.each([
    {
      decision: "approved",
      act: approve,
      accessNote:
        "The coupons for its unclaimed seats no longer work. Anyone who already claimed a seat keeps their access.",
    },
    {
      decision: "declined",
      act: decline,
      accessNote: "The seats you bought and their coupons have not changed.",
    },
  ])(
    "talks about seats when a team purchase is $decision",
    async ({ act, accessNote }) => {
      const team = testDb.insert(schema.teams).values({}).returning().get();
      const purchase = testDb.select().from(schema.purchases).get();
      if (!purchase) throw new Error("No purchase");
      testDb
        .insert(schema.coupons)
        .values({
          teamId: team.id,
          courseId: base.course.id,
          purchaseId: purchase.id,
          code: "SEAT-1",
        })
        .run();

      await act();

      await vi.waitFor(() => expect(gateway.sent).toHaveLength(1));
      expect(gateway.sent[0].data.accessNote).toBe(accessNote);
    }
  );

  it("does not send again once accepted", async () => {
    await approve();
    await vi.waitFor(() => expect(gateway.sent).toHaveLength(1));

    await sendAgainLater();

    expect(gateway.sent).toHaveLength(1);
  });

  it("approves when the send fails, and keeps the notification to send later", async () => {
    gateway.behavior = "fail";

    expect(await approve()).toEqual({ success: "Refund request approved." });
    await vi.waitFor(() => expect(console.error).toHaveBeenCalledOnce());

    gateway.behavior = "accept";
    await sendAgainLater();

    expect(gateway.sent).toHaveLength(2);
    expect(gateway.sent[1]).toEqual(gateway.sent[0]);
  });

  it("declines while the send hangs, without starting a second send", async () => {
    gateway.behavior = "hang";

    expect(await decline()).toEqual({ success: "Refund request declined." });
    await vi.waitFor(() => expect(gateway.sent).toHaveLength(1));

    await sendDueNotifications();
    expect(gateway.sent).toHaveLength(1);
  });

  it("saves nothing when the decision is refused", async () => {
    expect(await approve("500")).toMatchObject({ init: { status: 409 } });

    await sendAgainLater();

    expect(gateway.sent).toEqual([]);
    expect(await pendingIds()).toEqual([refundId]);
  });

  it.each([
    { decision: "approval", act: approve },
    { decision: "decline", act: decline },
  ])(
    "undoes the $decision when the notification can't be saved",
    async ({ act }) => {
      testDb
        .insert(schema.enrollments)
        .values({ userId: base.user.id, courseId: base.course.id })
        .run();
      testDb.run(
        sql`CREATE TRIGGER refuse_save BEFORE INSERT ON pending_notifications
            BEGIN SELECT RAISE(ABORT, 'disk full'); END`
      );

      await expect(act()).rejects.toThrow();

      expect(await pendingIds()).toEqual([refundId]);
      expect(testDb.select().from(schema.enrollments).all()).toHaveLength(1);
      expect(gateway.sent).toEqual([]);
    }
  );

  it("prints the decision email to the server log without Knock keys", async () => {
    const real = await vi.importActual<
      typeof import("~/lib/knock-gateway.server")
    >("~/lib/knock-gateway.server");
    gateway.send = real.knockGateway.send;

    await approve();

    await vi.waitFor(() => expect(console.log).toHaveBeenCalledOnce());
    expect(vi.mocked(console.log).mock.lastCall?.[0]).toBe(
      [
        "[notification] type=refund_decision to=test@example.com subject=Refund request approved — Test Course",
        "Hi Test User,",
        "",
        'We have approved your refund request for "Test Course". Your refund is $50.00.',
        "",
        "Your access to the course has now ended.",
        "",
        "— The Cadence team",
      ].join("\n")
    );

    // It counted as accepted, so it isn't printed again.
    await sendAgainLater();
    expect(console.log).toHaveBeenCalledOnce();
  });
});

describe("telling admins that notifications are stuck", () => {
  const NOTICE = "Some notifications haven't been sent";
  const MINUTE = 60_000;
  const start = new Date("2026-12-29T12:00:00Z").getTime();

  const readPageAt = async (ms: number) => {
    vi.setSystemTime(start + ms);
    await sendDueNotifications();
    return readPage(otherAdminId, "/admin/refunds");
  };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    vi.spyOn(console, "error").mockImplementation(() => {});
    gateway.behavior = "fail";
    await approve();
    await vi.waitFor(() => expect(console.error).toHaveBeenCalledOnce());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("says nothing for the first 15 minutes", async () => {
    expect(await readPageAt(15 * MINUTE)).not.toContain(NOTICE);
  });

  it("says when one has waited more than 15 minutes", async () => {
    const page = await readPageAt(16 * MINUTE);

    expect(page).toContain(NOTICE);
    expect(page).toContain(
      "1 has waited more than 15 minutes and is still being retried."
    );
    expect(page).not.toContain("won't be tried again");
  });

  it("says when one has failed for good", async () => {
    const page = await readPageAt(24 * HOUR);

    expect(page).toContain(NOTICE);
    expect(page).toContain("1 failed for good and won't be tried again.");
    expect(page).not.toContain("still being retried");
  });

  it("stops once it has been sent", async () => {
    expect(await readPageAt(16 * MINUTE)).toContain(NOTICE);

    gateway.behavior = "accept";
    expect(await readPageAt(30 * MINUTE)).not.toContain(NOTICE);
  });
});
