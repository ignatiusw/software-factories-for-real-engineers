import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "~/db/schema";
import { listPendingRefundRequests } from "~/lib/refunds.server";
import { setCurrentUserId } from "~/lib/session";
import { createTestDb, seedBaseData } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import { action } from "./courses.$slug.refund";

const PAGE_URL = "http://localhost/courses/test-course/refund";
const REASON = "Not the right level for me";

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString();

let base: ReturnType<typeof seedBaseData>;

function buy(
  createdAt: string,
  {
    userId = base.user.id,
    courseId = base.course.id,
    amountPaid = 7900,
  } = {}
) {
  return testDb
    .insert(schema.purchases)
    .values({ userId, courseId, amountPaid, createdAt })
    .returning()
    .get();
}

function buySeats(createdAt: string, seats = 1, claimedBy?: number) {
  const purchase = buy(createdAt);
  const team = testDb.insert(schema.teams).values({}).returning().get();
  for (let i = 0; i < seats; i++) {
    testDb
      .insert(schema.coupons)
      .values({
        teamId: team.id,
        courseId: purchase.courseId,
        purchaseId: purchase.id,
        code: `P${purchase.id}-${i}`,
        redeemedByUserId: i === 0 ? claimedBy : undefined,
      })
      .run();
  }
  return purchase;
}

async function requestRefund(form: Record<string, string>) {
  const setCookie = await setCurrentUserId(
    new Request(PAGE_URL),
    base.user.id
  );
  const request = new Request(PAGE_URL, {
    method: "POST",
    headers: { Cookie: setCookie.split(";")[0] },
    body: new URLSearchParams(form),
  });
  return action({
    request,
    url: new URL(request.url),
    params: { slug: "test-course" },
    pattern: "/courses/:slug/refund" as const,
    context: {} as never,
  });
}

const sentEmail = () => vi.mocked(console.log).mock.lastCall?.[0];

const purchasesWithPendingRequest = () =>
  listPendingRefundRequests().map((row) => row.purchase.id);

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  testDb = createTestDb();
  base = seedBaseData(testDb);
});

describe("requesting a refund", () => {
  it("is for the purchase the student chose, not their latest", async () => {
    const own = buy(daysAgo(3));
    buySeats(daysAgo(1));

    await requestRefund({ purchaseId: String(own.id), reason: REASON });

    expect(purchasesWithPendingRequest()).toEqual([own.id]);
  });

  it("refuses another student's purchase", async () => {
    buy(daysAgo(1));
    const other = buy(daysAgo(1), { userId: base.instructor.id });

    await expect(
      requestRefund({ purchaseId: String(other.id), reason: REASON })
    ).rejects.toMatchObject({ init: { status: 404 } });
    expect(purchasesWithPendingRequest()).toEqual([]);
  });

  it("refuses the student's purchase of another course", async () => {
    buy(daysAgo(1));
    const otherCourse = testDb
      .insert(schema.courses)
      .values({
        title: "Other Course",
        slug: "other-course",
        description: "Another course",
        salesCopy: "Another course",
        instructorId: base.instructor.id,
        categoryId: base.category.id,
        status: schema.CourseStatus.Published,
      })
      .returning()
      .get();
    const other = buy(daysAgo(1), { courseId: otherCourse.id });

    await expect(
      requestRefund({ purchaseId: String(other.id), reason: REASON })
    ).rejects.toMatchObject({ init: { status: 404 } });
    expect(purchasesWithPendingRequest()).toEqual([]);
  });

  it("does not guess when no purchase is chosen", async () => {
    buy(daysAgo(1));

    await expect(requestRefund({ reason: REASON })).rejects.toMatchObject({
      init: { status: 400 },
    });
    expect(purchasesWithPendingRequest()).toEqual([]);
  });

  it("refuses a purchase that is not refundable, even if another is", async () => {
    const tooOld = buy(daysAgo(15));
    buySeats(daysAgo(1));

    await expect(
      requestRefund({ purchaseId: String(tooOld.id), reason: REASON })
    ).rejects.toMatchObject({ init: { status: 403 } });
    expect(purchasesWithPendingRequest()).toEqual([]);
  });

  it("allows a second purchase while the first has a pending request", async () => {
    const own = buy(daysAgo(3));
    const team = buySeats(daysAgo(1));

    await requestRefund({ purchaseId: String(team.id), reason: REASON });
    await requestRefund({ purchaseId: String(own.id), reason: REASON });

    expect(purchasesWithPendingRequest().sort()).toEqual([own.id, team.id]);
  });

  it("emails the most that can be refunded", async () => {
    const own = buy(daysAgo(1));

    await requestRefund({ purchaseId: String(own.id), reason: REASON });

    expect(sentEmail()).toContain(
      "You paid $79.00. The most that can be refunded is $79.00."
    );
  });

  it("emails only the unclaimed seats' share for a team purchase", async () => {
    const team = buySeats(daysAgo(1), 2, base.instructor.id);

    await requestRefund({ purchaseId: String(team.id), reason: REASON });

    expect(sentEmail()).toContain(
      "You paid $79.00. The most that can be refunded is $39.50, for the 1 seat still unclaimed."
    );
  });

  it("does not promise a refund on a free purchase", async () => {
    const free = buy(daysAgo(1), { amountPaid: 0 });

    await requestRefund({ purchaseId: String(free.id), reason: REASON });

    expect(sentEmail()).not.toContain("The most that can be refunded");
  });
});
