import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "~/db/schema";
import { approveRefundRequest } from "~/lib/refunds.server";
import { createTestKnockGateway } from "~/test/knock-gateway";
import { requestAs } from "~/test/requests";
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

import { sendDueNotifications } from "~/lib/send-notifications.server";
import { action } from "./redeem.$code";

const CODE = "SEAT-1";
const OTHER_CODE = "SEAT-2";

let base: ReturnType<typeof seedBaseData>;
let purchaseId: number;
let adminId: number;

// The instructor buys two seats and the student redeems a coupon.
beforeEach(() => {
  testDb = createTestDb();
  gateway = createTestKnockGateway();
  base = seedBaseData(testDb);
  adminId = testDb
    .insert(schema.users)
    .values({
      name: "Admin",
      email: "admin@example.com",
      role: schema.UserRole.Admin,
    })
    .returning()
    .get().id;
  purchaseId = testDb
    .insert(schema.purchases)
    .values({
      userId: base.instructor.id,
      courseId: base.course.id,
      amountPaid: 7900,
    })
    .returning()
    .get().id;
  const team = testDb.insert(schema.teams).values({}).returning().get();
  testDb
    .insert(schema.coupons)
    .values(
      [CODE, OTHER_CODE].map((code) => ({
        teamId: team.id,
        courseId: base.course.id,
        purchaseId,
        code,
      }))
    )
    .run();
});

function approveRefund() {
  const request = testDb
    .insert(schema.refunds)
    .values({
      purchaseId,
      status: schema.RefundStatus.Requested,
      reason: "Bought too many seats",
    })
    .returning()
    .get();
  expect(approveRefundRequest(request.id, adminId, 7900)).toEqual({ ok: true });
}

const redeem = async (userId = base.user.id, code = CODE) =>
  action({
    ...(await requestAs(userId, `/redeem/${code}`, {
      form: { intent: "confirm-redeem" },
    })),
    params: { code },
    pattern: "/redeem/:code" as const,
  });

/** Claims a seat, which ends in a redirect to the course. */
const claim = async (userId?: number, code?: string) =>
  expect(redeem(userId, code)).rejects.toMatchObject({ status: 302 });

const enrollments = () => testDb.select().from(schema.enrollments).all();

describe("redeeming a coupon", () => {
  it("enrolls the student who claims the seat", async () => {
    await expect(redeem()).rejects.toMatchObject({ status: 302 });

    expect(enrollments()).toMatchObject([
      { userId: base.user.id, courseId: base.course.id },
    ]);
  });

  it("refuses a coupon whose seat has been refunded", async () => {
    approveRefund();

    expect(await redeem()).toMatchObject({
      data: { error: "This coupon's seat has been refunded" },
      init: { status: 400 },
    });
    expect(enrollments()).toEqual([]);
  });
});

describe("notifying the buyer of a claimed seat", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function sendAgainLater() {
    vi.setSystemTime(Date.now() + 3_600_000);
    await sendDueNotifications();
  }

  it("sends the buyer one notification for each seat claimed", async () => {
    await claim();
    await claim(adminId, OTHER_CODE);

    await vi.waitFor(() => expect(gateway.sent).toHaveLength(2));
    expect(gateway.sent[0]).toEqual({
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
      recipient: { id: base.instructor.id, email: "instructor@example.com" },
      type: "seat_claimed",
      data: {
        teamPurchaseId: purchaseId,
        claimantName: "Test User",
        courseTitle: "Test Course",
      },
    });
    expect(gateway.sent[1]).toMatchObject({
      recipient: { id: base.instructor.id },
      data: { teamPurchaseId: purchaseId, claimantName: "Admin" },
    });
  });

  it("says nothing when the buyer claims a seat", async () => {
    await claim(base.instructor.id);

    await sendAgainLater();

    expect(enrollments()).toHaveLength(1);
    expect(gateway.sent).toEqual([]);
  });

  it("says nothing when the claim is refused", async () => {
    approveRefund();
    await sendDueNotifications();
    gateway.sent.length = 0;

    expect(await redeem()).toMatchObject({ init: { status: 400 } });
    await sendAgainLater();

    expect(gateway.sent).toEqual([]);
  });

  it("claims the seat when the send fails, and sends it later", async () => {
    gateway.behavior = "fail";
    await claim();
    await vi.waitFor(() => expect(console.error).toHaveBeenCalledOnce());

    gateway.behavior = "accept";
    await sendAgainLater();

    expect(gateway.sent).toHaveLength(2);
    expect(gateway.sent[1]).toEqual(gateway.sent[0]);
  });

  it("claims the seat while the send hangs", async () => {
    gateway.behavior = "hang";

    await claim();

    expect(enrollments()).toHaveLength(1);
  });

  it.each(["enrollments", "pending_notifications"])(
    "undoes the claim when saving to %s fails",
    async (table) => {
      testDb.run(
        sql.raw(`CREATE TRIGGER refuse_save BEFORE INSERT ON ${table}
                 BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
      );
      await expect(redeem()).rejects.toThrow();
      expect(enrollments()).toEqual([]);
      expect(gateway.sent).toEqual([]);

      // The coupon still works.
      testDb.run(sql`DROP TRIGGER refuse_save`);
      await claim();
    }
  );
});
