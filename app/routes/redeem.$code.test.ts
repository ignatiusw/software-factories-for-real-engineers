import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "~/db/schema";
import { approveRefundRequest } from "~/lib/refunds.server";
import { setCurrentUserId } from "~/lib/session";
import { createTestDb, seedBaseData } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import { action } from "./redeem.$code";

const CODE = "SEAT-1";
const PAGE_URL = `http://localhost/redeem/${CODE}`;

let base: ReturnType<typeof seedBaseData>;
let purchaseId: number;
let adminId: number;

// The instructor buys the seat and the student redeems its coupon.
beforeEach(() => {
  testDb = createTestDb();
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
    .values({
      teamId: team.id,
      courseId: base.course.id,
      purchaseId,
      code: CODE,
    })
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

async function redeem() {
  const setCookie = await setCurrentUserId(
    new Request(PAGE_URL),
    base.user.id
  );
  const request = new Request(PAGE_URL, {
    method: "POST",
    headers: { Cookie: setCookie.split(";")[0] },
    body: new URLSearchParams({ intent: "confirm-redeem" }),
  });
  return action({
    request,
    url: new URL(request.url),
    params: { code: CODE },
    pattern: "/redeem/:code" as const,
    context: {} as never,
  });
}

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
