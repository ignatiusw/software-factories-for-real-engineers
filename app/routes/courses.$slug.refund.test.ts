import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "~/db/schema";
import { listPendingRefundRequests } from "~/lib/refunds.server";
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
import { action } from "./courses.$slug.refund";

const PAGE = "/courses/test-course/refund";
const REASON = "Not the right level for me";

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString();

let base: ReturnType<typeof seedBaseData>;

function buy(
  createdAt: string,
  { userId = base.user.id, courseId = base.course.id, amountPaid = 7900 } = {}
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

async function requestRefund(
  form: Record<string, string>,
  userId = base.user.id
) {
  return action({
    ...(await requestAs(userId, PAGE, { form })),
    params: { slug: "test-course" },
    pattern: "/courses/:slug/refund" as const,
  });
}

function addAdmin(name: string) {
  return testDb
    .insert(schema.users)
    .values({
      name,
      email: `${name.toLowerCase()}@example.com`,
      role: schema.UserRole.Admin,
    })
    .returning()
    .get();
}

const sentOfType = (type: schema.NotificationType) =>
  gateway.sent.filter((sent) => sent.type === type);

const purchasesWithPendingRequest = () =>
  listPendingRefundRequests().map((row) => row.purchase.id);

beforeEach(() => {
  testDb = createTestDb();
  gateway = createTestKnockGateway();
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
});

describe("the student's receipt", () => {
  const receipts = () => sentOfType(schema.NotificationType.RefundReceipt);

  it("is sent once, to the student", async () => {
    addAdmin("Grace");
    const own = buy(daysAgo(1));

    await requestRefund({ purchaseId: String(own.id), reason: REASON });

    const [request] = listPendingRefundRequests();
    expect(receipts()).toEqual([
      {
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
        recipient: { id: base.user.id, email: "test@example.com" },
        type: "refund_receipt",
        data: {
          refundRequestId: request.id,
          studentName: "Test User",
          courseTitle: "Test Course",
          amountPaid: "$79.00",
          maxRefundNote: "The most that can be refunded is $79.00.",
          consequence:
            "Any refund, even a partial one, ends the access this purchase paid for.",
        },
      },
    ]);
  });

  it("is about the unclaimed seats for a team purchase", async () => {
    const team = buySeats(daysAgo(1), 2, base.instructor.id);

    await requestRefund({ purchaseId: String(team.id), reason: REASON });

    expect(receipts()[0].data).toMatchObject({
      amountPaid: "$79.00",
      maxRefundNote:
        "The most that can be refunded is $39.50, for the 1 seat still unclaimed. This goes down if more seats are claimed before an admin decides.",
      consequence:
        "Any refund, even a partial one, stops the coupons for its unclaimed seats from working.",
    });
  });

  it("mentions no consequence when the student keeps their access", async () => {
    buySeats(daysAgo(2), 1, base.user.id);
    const own = buy(daysAgo(1));

    await requestRefund({ purchaseId: String(own.id), reason: REASON });

    expect(receipts()[0].data).toMatchObject({ consequence: null });
  });

  it("does not promise a refund on a free purchase", async () => {
    const free = buy(daysAgo(1), { amountPaid: 0 });

    await requestRefund({ purchaseId: String(free.id), reason: REASON });

    expect(receipts()[0].data).toMatchObject({ maxRefundNote: null });
  });
});

describe("notifying admins of a refund request", () => {
  it("tells every admin, but not the instructor or the student", async () => {
    const admins = [addAdmin("Grace"), addAdmin("Ada")];
    const own = buy(daysAgo(1));

    await requestRefund({ purchaseId: String(own.id), reason: REASON });

    const [request] = listPendingRefundRequests();
    const sent = sentOfType(schema.NotificationType.RefundRequest);
    expect(sent.map(({ recipient }) => recipient)).toEqual(
      admins.map(({ id, email }) => ({ id, email }))
    );
    for (const { data } of sent) {
      expect(data).toEqual({
        refundRequestId: request.id,
        studentName: "Test User",
        courseTitle: "Test Course",
        maxRefund: "$79.00",
      });
    }
  });

  it("tells the other admins, not the admin who asked", async () => {
    const asking = addAdmin("Grace");
    const other = addAdmin("Ada");
    const own = buy(daysAgo(1), { userId: asking.id });

    await requestRefund(
      { purchaseId: String(own.id), reason: REASON },
      asking.id
    );

    expect(
      sentOfType(schema.NotificationType.RefundRequest).map(
        ({ recipient }) => recipient.id
      )
    ).toEqual([other.id]);
  });

  it("gives only the unclaimed seats' share for a team purchase", async () => {
    addAdmin("Grace");
    const team = buySeats(daysAgo(1), 2, base.instructor.id);

    await requestRefund({ purchaseId: String(team.id), reason: REASON });

    expect(
      sentOfType(schema.NotificationType.RefundRequest)[0].data
    ).toMatchObject({ maxRefund: "$39.50" });
  });

  it("never sends the student's reason", async () => {
    addAdmin("Grace");
    const own = buy(daysAgo(1));

    await requestRefund({ purchaseId: String(own.id), reason: REASON });

    expect(gateway.sent).toHaveLength(2);
    expect(JSON.stringify(gateway.sent)).not.toContain(REASON);
  });
});

describe("saving a refund request with its notifications", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    addAdmin("Grace");
  });

  it.each(["refund_request", "refund_receipt"])(
    "undoes everything when the %s can't be saved",
    async (type) => {
      const own = buy(daysAgo(1));
      testDb.run(
        sql.raw(`CREATE TRIGGER refuse_save BEFORE INSERT ON pending_notifications
          WHEN NEW.type = '${type}'
          BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
      );

      await expect(
        requestRefund({ purchaseId: String(own.id), reason: REASON })
      ).rejects.toThrow();
      await sendDueNotifications();

      expect(purchasesWithPendingRequest()).toEqual([]);
      expect(gateway.sent).toEqual([]);
    }
  );

  it("saves nothing when the request is refused", async () => {
    const tooOld = buy(daysAgo(15));

    await expect(
      requestRefund({ purchaseId: String(tooOld.id), reason: REASON })
    ).rejects.toMatchObject({ init: { status: 403 } });
    await sendDueNotifications();

    expect(gateway.sent).toEqual([]);
  });

  it.each(["fail", "hang"] as const)(
    "makes the request when sends %s",
    async (behavior) => {
      gateway.behavior = behavior;
      const own = buy(daysAgo(1));

      const response = await requestRefund({
        purchaseId: String(own.id),
        reason: REASON,
      });

      expect(response).toMatchObject({ status: 302 });
      expect(purchasesWithPendingRequest()).toEqual([own.id]);
      expect(gateway.sent).toHaveLength(2);
    }
  );
});

it("prints both emails to the server log without Knock keys", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const real = await vi.importActual<
    typeof import("~/lib/knock-gateway.server")
  >("~/lib/knock-gateway.server");
  gateway.send = real.knockGateway.send;
  addAdmin("Grace");
  const own = buy(daysAgo(1));

  await requestRefund({ purchaseId: String(own.id), reason: REASON });

  const logged = vi
    .mocked(console.log)
    .mock.calls.map(([text]) => [
      String(text).replace(/\/turn-off-emails\/\S+/, "<link>"),
    ]);
  expect(logged).toEqual([
    [
      [
        "[notification] type=refund_request to=grace@example.com subject=New refund request from Test User for Test Course",
        "Test User has asked for a refund for Test Course. The most that can be refunded is $79.00.",
        "Turn off these emails: <link>",
      ].join("\n"),
    ],
    [
      [
        "[notification] type=refund_receipt to=test@example.com subject=We received your refund request for Test Course",
        "Hi Test User,",
        "",
        'We have your refund request for "Test Course".',
        "You paid $79.00. The most that can be refunded is $79.00.",
        "",
        "An admin will review your request and decide whether to refund you, and how much. Any refund, even a partial one, ends the access this purchase paid for. You do not need to do anything else — we will email you with the decision and the amount of any refund.",
        "",
        "— The Cadence team",
      ].join("\n"),
    ],
  ]);
});
