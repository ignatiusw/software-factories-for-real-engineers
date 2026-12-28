import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import * as schema from "~/db/schema";
import { createTestDb, seedBaseData } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import {
  approveRefundRequest,
  buildRefundDecisionEmail,
  declineRefundRequest,
  findIndividualPurchase,
  getRefundBlock,
  getRefundProgress,
  listPendingRefundRequests,
} from "./refunds.server";

const DAY = 86_400_000;
const daysAgo = (days: number) =>
  new Date(Date.now() - days * DAY).toISOString();

let base: ReturnType<typeof seedBaseData>;
let adminId: number;
let lessonIds: number[];

function addUser(name: string, role = schema.UserRole.Student) {
  return testDb
    .insert(schema.users)
    .values({ name, email: `${name}@example.com`, role })
    .returning()
    .get().id;
}

function buy(userId: number, amountPaid = 7900, createdAt = daysAgo(1)) {
  return testDb
    .insert(schema.purchases)
    .values({ userId, courseId: base.course.id, amountPaid, createdAt })
    .returning()
    .get();
}

function enroll(userId: number) {
  testDb
    .insert(schema.enrollments)
    .values({ userId, courseId: base.course.id })
    .run();
}

function buySeats(userId: number, seats: number, createdAt = daysAgo(1)) {
  const purchase = buy(userId, 7900 * seats, createdAt);
  const team = testDb.insert(schema.teams).values({}).returning().get();
  const seatIds = Array.from(
    { length: seats },
    (_, i) =>
      testDb
        .insert(schema.coupons)
        .values({
          teamId: team.id,
          courseId: base.course.id,
          purchaseId: purchase.id,
          code: `P${purchase.id}-${i}`,
        })
        .returning()
        .get().id
  );
  return { purchase, seatIds };
}

function claim(seatId: number, userId: number) {
  testDb
    .update(schema.coupons)
    .set({ redeemedByUserId: userId, redeemedAt: daysAgo(0) })
    .where(eq(schema.coupons.id, seatId))
    .run();
  enroll(userId);
}

function requestRefund(purchaseId: number, requestedAt = daysAgo(0)) {
  return testDb
    .insert(schema.refunds)
    .values({ purchaseId, reason: "Not the right level for me", requestedAt })
    .returning()
    .get().id;
}

function complete(userId: number, lessonId: number) {
  testDb
    .insert(schema.lessonProgress)
    .values({
      userId,
      lessonId,
      status: schema.LessonProgressStatus.Completed,
    })
    .run();
}

function watch(userId: number, lessonId: number, positionSeconds: number) {
  testDb
    .insert(schema.videoWatchEvents)
    .values({ userId, lessonId, positionSeconds, eventType: "progress" })
    .run();
}

const getRefund = (id: number) =>
  testDb.select().from(schema.refunds).where(eq(schema.refunds.id, id)).get();

const isEnrolled = (userId: number) =>
  !!testDb
    .select()
    .from(schema.enrollments)
    .where(
      and(
        eq(schema.enrollments.userId, userId),
        eq(schema.enrollments.courseId, base.course.id)
      )
    )
    .get();

const refundedSeatIds = () =>
  testDb
    .select()
    .from(schema.coupons)
    .all()
    .filter((seat) => seat.refundedAt !== null)
    .map((seat) => seat.id);

beforeEach(() => {
  testDb = createTestDb();
  base = seedBaseData(testDb);
  adminId = addUser("admin", schema.UserRole.Admin);
  const mod = testDb
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Module", position: 1 })
    .returning()
    .get();
  lessonIds = Array.from(
    { length: 4 },
    (_, i) =>
      testDb
        .insert(schema.lessons)
        .values({ moduleId: mod.id, title: `Lesson ${i}`, position: i })
        .returning()
        .get().id
  );
});

describe("approving an individual purchase", () => {
  it("records the refund, ends access, and keeps progress", () => {
    const purchase = buy(base.user.id);
    enroll(base.user.id);
    complete(base.user.id, lessonIds[0]);
    watch(base.user.id, lessonIds[0], 600);
    const refundId = requestRefund(purchase.id);

    expect(approveRefundRequest(refundId, adminId, 7900)).toEqual({ ok: true });

    expect(getRefund(refundId)).toMatchObject({
      status: schema.RefundStatus.Approved,
      amountRefunded: 7900,
      resolvedByUserId: adminId,
      resolvedAt: expect.any(String),
    });
    expect(isEnrolled(base.user.id)).toBe(false);
    expect(getRefundProgress(base.user.id, base.course.id)).toEqual({
      completedLessons: 1,
      totalLessons: 4,
      secondsWatched: 600,
    });
  });

  it("ends access on a partial refund too", () => {
    const purchase = buy(base.user.id);
    enroll(base.user.id);

    approveRefundRequest(requestRefund(purchase.id), adminId, 100);

    expect(isEnrolled(base.user.id)).toBe(false);
  });

  it("leaves other students enrolled", () => {
    const other = addUser("other");
    enroll(other);
    enroll(base.user.id);

    approveRefundRequest(requestRefund(buy(base.user.id).id), adminId, 7900);

    expect(isEnrolled(other)).toBe(true);
  });

  it("keeps access that comes from a claimed seat", () => {
    const purchase = buy(base.user.id);
    enroll(base.user.id);
    claim(buySeats(addUser("buyer"), 1).seatIds[0], base.user.id);

    approveRefundRequest(requestRefund(purchase.id), adminId, 7900);

    expect(isEnrolled(base.user.id)).toBe(true);
  });

  it.each([0, -1, 10.5, 7901])("rejects an amount of %s cents", (amount) => {
    enroll(base.user.id);
    const refundId = requestRefund(buy(base.user.id).id);

    expect(approveRefundRequest(refundId, adminId, amount).ok).toBe(false);

    expect(getRefund(refundId)?.status).toBe(schema.RefundStatus.Requested);
    expect(isEnrolled(base.user.id)).toBe(true);
  });
});

describe("approving a team purchase", () => {
  it("stops every unclaimed coupon on a partial refund, and nothing else", () => {
    buy(base.user.id, 7900, daysAgo(3));
    enroll(base.user.id);
    const { purchase, seatIds } = buySeats(base.user.id, 5);
    const other = buySeats(base.user.id, 1);

    const result = approveRefundRequest(
      requestRefund(purchase.id),
      adminId,
      10000
    );

    expect(result).toEqual({ ok: true });
    expect(refundedSeatIds()).toEqual(seatIds);
    expect(refundedSeatIds()).not.toContain(other.seatIds[0]);
    expect(isEnrolled(base.user.id)).toBe(true);
  });

  it("caps the amount at the seats still unclaimed when it is approved", () => {
    const { purchase, seatIds } = buySeats(base.user.id, 5);
    const refundId = requestRefund(purchase.id);
    const claimers = [addUser("one"), addUser("two")];
    claimers.forEach((userId, i) => claim(seatIds[i], userId));

    expect(approveRefundRequest(refundId, adminId, 39500)).toMatchObject({
      ok: false,
      status: 409,
      error: "The most you can refund is $237.00.",
    });
    expect(refundedSeatIds()).toEqual([]);

    expect(approveRefundRequest(refundId, adminId, 23700).ok).toBe(true);
    expect(refundedSeatIds()).toEqual(seatIds.slice(2));
    expect(claimers.every(isEnrolled)).toBe(true);
  });

  it("can only be declined once every seat is claimed", () => {
    const { purchase, seatIds } = buySeats(base.user.id, 1);
    const refundId = requestRefund(purchase.id);
    claim(seatIds[0], addUser("claimer"));

    expect(approveRefundRequest(refundId, adminId, 100).ok).toBe(false);
    expect(
      declineRefundRequest(refundId, adminId, "Every seat was claimed").ok
    ).toBe(true);
  });
});

describe("deciding", () => {
  it("declines with a reason and leaves access alone", () => {
    enroll(base.user.id);
    const refundId = requestRefund(buy(base.user.id).id);

    declineRefundRequest(refundId, adminId, "Please try module two first");

    expect(getRefund(refundId)).toMatchObject({
      status: schema.RefundStatus.Declined,
      declineReason: "Please try module two first",
      amountRefunded: null,
      resolvedByUserId: adminId,
    });
    expect(isEnrolled(base.user.id)).toBe(true);
  });

  it("refuses to decide the same request twice", () => {
    const refundId = requestRefund(buy(base.user.id).id);
    approveRefundRequest(refundId, adminId, 5000);

    expect(approveRefundRequest(refundId, adminId, 7900)).toMatchObject({
      status: 409,
    });
    expect(
      declineRefundRequest(refundId, adminId, "Changed my mind")
    ).toMatchObject({ status: 409 });
    expect(getRefund(refundId)).toMatchObject({
      status: schema.RefundStatus.Approved,
      amountRefunded: 5000,
    });
  });

  it("refuses to let an admin decide their own request", () => {
    const refundId = requestRefund(buy(adminId).id);

    expect(approveRefundRequest(refundId, adminId, 7900)).toMatchObject({
      status: 403,
    });
    expect(
      declineRefundRequest(refundId, adminId, "Not refunding myself")
    ).toMatchObject({ status: 403 });
  });

  it("reports a request that does not exist", () => {
    expect(approveRefundRequest(999, adminId, 100)).toMatchObject({
      status: 404,
    });
  });
});

describe("listPendingRefundRequests", () => {
  it("lists only pending requests, oldest first", () => {
    const newer = requestRefund(buy(base.user.id).id, daysAgo(1));
    const older = requestRefund(buy(addUser("a")).id, daysAgo(3));
    const decided = requestRefund(buy(addUser("b")).id, daysAgo(5));
    declineRefundRequest(decided, adminId, "Outside our policy");

    expect(listPendingRefundRequests().map((row) => row.id)).toEqual([
      older,
      newer,
    ]);
  });
});

describe("getRefundBlock", () => {
  it("allows a fresh purchase, and another request after a decline", () => {
    const purchase = buy(base.user.id);
    expect(getRefundBlock(purchase)).toBeNull();

    const refundId = requestRefund(purchase.id);
    expect(getRefundBlock(purchase)?.message).toMatch(/pending/);

    declineRefundRequest(refundId, adminId, "Please say more");
    expect(getRefundBlock(purchase)).toBeNull();
  });

  it("blocks a purchase that has had a partial refund", () => {
    const purchase = buy(base.user.id);
    approveRefundRequest(requestRefund(purchase.id), adminId, 100);

    expect(getRefundBlock(purchase)?.message).toMatch(/already been refunded/);
  });

  it("blocks at half the lessons, but not before", () => {
    const purchase = buy(base.user.id);
    complete(base.user.id, lessonIds[0]);
    expect(getRefundBlock(purchase)).toBeNull();

    complete(base.user.id, lessonIds[1]);
    expect(getRefundBlock(purchase)?.message).toMatch(/completed too much/);
  });

  it("blocks at two hours watched", () => {
    const purchase = buy(base.user.id);
    watch(base.user.id, lessonIds[0], 3600);
    watch(base.user.id, lessonIds[1], 3599);
    expect(getRefundBlock(purchase)).toBeNull();

    watch(base.user.id, lessonIds[1], 3600);
    expect(getRefundBlock(purchase)?.message).toMatch(/watched too much/);
  });

  it("allows the whole fourteenth day and blocks the fifteenth", () => {
    expect(getRefundBlock(buy(base.user.id, 7900, daysAgo(14)))).toBeNull();
    expect(
      getRefundBlock(buy(base.user.id, 7900, daysAgo(15)))?.message
    ).toMatch(/window has closed/);
  });

  it("blocks a team purchase once every seat is claimed, but not before", () => {
    const { purchase, seatIds } = buySeats(base.user.id, 2);
    expect(getRefundBlock(purchase)).toBeNull();

    claim(seatIds[0], addUser("one"));
    expect(getRefundBlock(purchase)).toBeNull();

    claim(seatIds[1], addUser("two"));
    expect(getRefundBlock(purchase)).toMatchObject({
      status: 403,
      message: "Every seat in this team purchase has been claimed.",
    });
  });
});

describe("findIndividualPurchase", () => {
  it("skips refunded and team purchases", () => {
    const refunded = buy(base.user.id, 7900, daysAgo(9));
    approveRefundRequest(requestRefund(refunded.id), adminId, 7900);
    expect(findIndividualPurchase(base.user.id, base.course.id)).toBe(
      undefined
    );

    const current = buy(base.user.id, 3900, daysAgo(3));
    buySeats(base.user.id, 2, daysAgo(1));
    expect(findIndividualPurchase(base.user.id, base.course.id)?.id).toBe(
      current.id
    );
  });
});

describe("buildRefundDecisionEmail", () => {
  it("states the amount and that access has ended", () => {
    const refundId = requestRefund(buy(base.user.id).id);
    expect(buildRefundDecisionEmail(refundId)).toBeNull();

    approveRefundRequest(refundId, adminId, 5000);
    const email = buildRefundDecisionEmail(refundId);
    expect(email?.body).toContain("$50.00");
    expect(email?.body).toContain("access to the course has now ended");
  });

  it("gives the reason for a decline", () => {
    const refundId = requestRefund(buy(base.user.id).id);
    declineRefundRequest(refundId, adminId, "Please try module two first");

    const email = buildRefundDecisionEmail(refundId);
    expect(email?.body).toContain("Please try module two first");
    expect(email?.body).toContain("has not changed");
  });

  it("talks about seats, not the buyer's access, when a team purchase is declined", () => {
    const refundId = requestRefund(buySeats(base.user.id, 2).purchase.id);
    declineRefundRequest(refundId, adminId, "Please try module two first");

    const email = buildRefundDecisionEmail(refundId);
    expect(email?.body).toContain("The seats you bought and their coupons have not changed.");
    expect(email?.body).not.toContain("Your access");
  });
});
