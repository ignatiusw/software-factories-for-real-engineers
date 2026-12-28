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

import { loader } from "./courses.$slug";

const PAGE_URL = "http://localhost/courses/test-course";

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString();

let base: ReturnType<typeof seedBaseData>;

function buy(createdAt: string, amountPaid = 7900) {
  return testDb
    .insert(schema.purchases)
    .values({
      userId: base.user.id,
      courseId: base.course.id,
      amountPaid,
      createdAt,
    })
    .returning()
    .get();
}

function buySeats(createdAt: string, seats: number, claimedBy?: number) {
  const purchase = buy(createdAt, 7900 * seats);
  const team = testDb.insert(schema.teams).values({}).returning().get();
  for (let i = 0; i < seats; i++) {
    testDb
      .insert(schema.coupons)
      .values({
        teamId: team.id,
        courseId: base.course.id,
        purchaseId: purchase.id,
        code: `P${purchase.id}-${i}`,
        redeemedByUserId: i === 0 ? claimedBy : undefined,
      })
      .run();
  }
  return purchase;
}

function enroll() {
  testDb
    .insert(schema.enrollments)
    .values({ userId: base.user.id, courseId: base.course.id })
    .run();
}

async function loadRefundablePurchases() {
  const setCookie = await setCurrentUserId(
    new Request(PAGE_URL),
    base.user.id
  );
  const request = new Request(PAGE_URL, {
    headers: { Cookie: setCookie.split(";")[0] },
  });
  const page = await loader({
    request,
    url: new URL(request.url),
    params: { slug: "test-course" },
    pattern: "/courses/:slug" as const,
    context: {} as never,
  });
  return page.refundablePurchases;
}

beforeEach(() => {
  testDb = createTestDb();
  base = seedBaseData(testDb);
});

describe("the purchases a student can ask for a refund on", () => {
  it("lists every refundable one, latest first, with what tells them apart", async () => {
    enroll();
    const own = buy(daysAgo(3));
    const team = buySeats(daysAgo(1), 2);

    expect(await loadRefundablePurchases()).toEqual([
      {
        id: team.id,
        purchasedAt: team.createdAt,
        amountPaid: 15800,
        isTeamPurchase: true,
        totalSeats: 2,
        unclaimedSeats: 2,
        maxAmount: 15800,
        endsEnrollment: false,
      },
      {
        id: own.id,
        purchasedAt: own.createdAt,
        amountPaid: 7900,
        isTeamPurchase: false,
        totalSeats: 0,
        unclaimedSeats: 0,
        maxAmount: 7900,
        endsEnrollment: true,
      },
    ]);
  });

  it("still lists one when a later purchase is not refundable", async () => {
    enroll();
    const own = buy(daysAgo(3));
    buySeats(daysAgo(1), 1, base.instructor.id);

    const listed = await loadRefundablePurchases();

    expect(listed.map((purchase) => purchase.id)).toEqual([own.id]);
  });

  it("includes a team purchase when the student is not enrolled", async () => {
    const team = buySeats(daysAgo(1), 2);

    const listed = await loadRefundablePurchases();

    expect(listed.map((purchase) => purchase.id)).toEqual([team.id]);
  });

  it("counts only unclaimed seats towards the most that can be refunded", async () => {
    buySeats(daysAgo(1), 2, base.instructor.id);

    expect(await loadRefundablePurchases()).toMatchObject([
      { amountPaid: 15800, unclaimedSeats: 1, maxAmount: 7900 },
    ]);
  });
});
