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

import { action, loader } from "./admin.refunds";

const PAGE_URL = "http://localhost/admin/refunds";

let base: ReturnType<typeof seedBaseData>;
let adminId: number;
let refundId: number;

async function requestAs(userId: number | null, form?: Record<string, string>) {
  const headers = new Headers();
  if (userId !== null) {
    const setCookie = await setCurrentUserId(new Request(PAGE_URL), userId);
    headers.set("Cookie", setCookie.split(";")[0]);
  }
  return new Request(PAGE_URL, {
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
