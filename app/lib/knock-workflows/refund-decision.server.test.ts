import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NotificationType, RefundStatus } from "~/db/schema";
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

const approved: NotificationEvent = {
  type: NotificationType.RefundDecision,
  data: {
    refundRequestId: 7,
    studentName: "Maya",
    courseTitle: "Q&A in Node.js",
    decision: RefundStatus.Approved,
    amountRefunded: "$49.00",
    declineReason: null,
    accessNote: "Your access to the course has now ended.",
  },
};
const declined: NotificationEvent = {
  type: NotificationType.RefundDecision,
  data: {
    ...approved.data,
    decision: RefundStatus.Declined,
    amountRefunded: null,
    declineReason: "Please try module two first.\nIt's easier.",
    accessNote: "Your access to the course has not changed.",
  },
};

async function render(event: NotificationEvent) {
  const { workflow, data } = await sendToKnock(event);
  const [row, email, ...others] = renderWorkflow(workflow, [data]);
  // No wait between them, or after.
  expect(others).toEqual([]);
  return { row, email };
}

const FOOTER = `View in Settings: https://cadence.test/settings

You're getting this because you asked for a refund. We always send these emails.`;

it("emails an approval", async () => {
  const { email } = await render(approved);

  expect(email.subject).toBe(
    "Your refund request for Q&A in Node.js was approved"
  );
  expect(email.text?.trim()).toBe(`Cadence

Hi Maya,

We have approved your refund request for "Q&A in Node.js". Your refund is $49.00.

Your access to the course has now ended.

— The Cadence team

${FOOTER}`);
  expect(email.html).toContain("Your refund is $49.00.");
  expect(email.html).toContain("Q&#38;A in Node.js");
});

it("emails a decline with the admin's reason", async () => {
  const { email } = await render(declined);

  expect(email.subject).toBe(
    "Your refund request for Q&A in Node.js was declined"
  );
  expect(email.text?.trim()).toBe(`Cadence

Hi Maya,

We have declined your refund request for "Q&A in Node.js".

Reason: Please try module two first.
It's easier.

Your access to the course has not changed.

— The Cadence team

${FOOTER}`);
  expect(email.html).toContain("Reason: Please try module two first.");
});

it.each([
  { event: approved, decision: "approved" },
  { event: declined, decision: "declined" },
])("shows a bell row and opens Settings when $decision", async (example) => {
  const { row, email } = await render(example.event);

  expect(row.row?.trim()).toBe(
    `<p>Your refund request for <strong>Q&#38;A in Node.js</strong> was ${example.decision}</p>`
  );
  expect(row.actionUrl).toBe("https://cadence.test/settings");
  expect(email.html).toMatch(
    /<a [^>]*href="https:\/\/cadence\.test\/settings"[^>]*>View in Settings<\/a>/
  );
});

it("is always sent, so it offers no way to turn it off", async () => {
  expect(readWorkflow("refund-decision").settings.override_preferences).toBe(
    true
  );
  const { email } = await render(approved);
  expect(email.overrides).not.toHaveProperty("json_overrides");
});
