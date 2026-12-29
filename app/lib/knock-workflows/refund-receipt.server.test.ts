import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NotificationType } from "~/db/schema";
import type { NotificationEvent } from "~/lib/notification-events";
import { seedKnockPrefix } from "~/test/fake-knock";
import { readWorkflow, renderWorkflow, sendToKnock } from "~/test/knock-files";
import { createTestDb } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

beforeEach(() => {
  testDb = createTestDb();
  seedKnockPrefix(testDb);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const receipt: Extract<
  NotificationEvent,
  { type: NotificationType.RefundReceipt }
> = {
  type: NotificationType.RefundReceipt,
  data: {
    refundRequestId: 7,
    studentName: "Maya",
    courseTitle: "Q&A in Node.js",
    amountPaid: "$49.00",
    maxRefundNote: "The most that can be refunded is $49.00.",
    consequence:
      "Any refund, even a partial one, ends the access this purchase paid for.",
  },
};

async function renderEmail(event: NotificationEvent) {
  const { workflow, data } = await sendToKnock(event);
  const [email, ...others] = renderWorkflow(workflow, [data]);
  // Only an email: a receipt is never in the bell.
  expect(others).toEqual([]);
  expect(email.row).toBeUndefined();
  return email;
}

it("confirms the request", async () => {
  const email = await renderEmail(receipt);

  expect(email.subject).toBe(
    "We received your refund request for Q&A in Node.js"
  );
  expect(email.text?.trim()).toBe(`Cadence

Hi Maya,

We have your refund request for "Q&A in Node.js".
You paid $49.00. The most that can be refunded is $49.00.

An admin will review your request and decide whether to refund you, and how much. Any refund, even a partial one, ends the access this purchase paid for. You do not need to do anything else — we will email you with the decision and the amount of any refund.

— The Cadence team

View in Settings: https://cadence.test/settings

You're getting this because you asked for a refund. We always send these emails.`);
  expect(email.html).toContain("Q&#38;A in Node.js");
  expect(email.html).toContain(
    "You paid $49.00. The most that can be refunded is $49.00."
  );
  expect(email.html).toContain(
    "and how much. Any refund, even a partial one, ends the access this purchase paid for. You do not"
  );
  expect(email.html).toMatch(
    /<a [^>]*href="https:\/\/cadence\.test\/settings"[^>]*>View in Settings<\/a>/
  );
});

it("leaves out what doesn't apply", async () => {
  const email = await renderEmail({
    ...receipt,
    data: { ...receipt.data, maxRefundNote: null, consequence: null },
  });

  for (const body of [email.text, email.html]) {
    expect(body).toMatch(/You paid \$49\.00\.(\n|<)/);
    expect(body).toContain("and how much. You do not need to do anything else");
  }
});

it("is always sent, so it offers no way to turn it off", async () => {
  expect(readWorkflow("refund-receipt").settings.override_preferences).toBe(
    true
  );
  const email = await renderEmail(receipt);
  expect(email.overrides).not.toHaveProperty("json_overrides");
});
