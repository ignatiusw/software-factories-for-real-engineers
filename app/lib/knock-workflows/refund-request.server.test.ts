import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NotificationType } from "~/db/schema";
import type { NotificationEvent } from "~/lib/notification-events";
import { seedKnockPrefix } from "~/test/fake-knock";
import {
  readWorkflow,
  renderWorkflow,
  sendToKnock,
  withoutLink,
} from "~/test/knock-files";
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

const requested: NotificationEvent = {
  type: NotificationType.RefundRequest,
  data: {
    refundRequestId: 7,
    studentName: "Maya",
    courseTitle: "Q&A in Node.js",
    maxRefund: "$49.00",
  },
};

async function render() {
  const { workflow, data } = await sendToKnock(requested);
  const [row, email, ...others] = renderWorkflow(workflow, [data]);
  // No wait between them, or after.
  expect(others).toEqual([]);
  return { row, email };
}

it("emails who asked, the course and the most that can be refunded", async () => {
  const { email } = await render();

  expect(email.subject).toBe("New refund request from Maya for Q&A in Node.js");
  expect(withoutLink(email.text)).toBe(`Cadence

Maya has asked for a refund for Q&A in Node.js. The most that can be refunded is $49.00.

Review request: https://cadence.test/admin/refunds?request=7

You're getting this because you're a Cadence admin.

Turn off refund request emails: <link>
Email settings: https://cadence.test/settings`);
  expect(email.html).toContain(
    "<strong>Maya</strong> has asked for a refund for <strong>Q&#38;A in Node.js</strong>. The most that can be refunded is $49.00."
  );
  expect(email.html).toMatch(
    /<a [^>]*href="https:\/\/cadence\.test\/admin\/refunds\?request=7"[^>]*>Review request<\/a>/
  );
  expect(email.html).toMatch(
    /<a [^>]*href="https:\/\/cadence\.test\/settings"[^>]*>Email settings<\/a>/
  );
});

it("shows a bell row that opens the request", async () => {
  const { row } = await render();

  expect(row.row?.trim()).toBe(
    "<p><strong>Maya</strong> asked for a refund for <strong>Q&#38;A in Node.js</strong></p>"
  );
  expect(row.actionUrl).toBe("https://cadence.test/admin/refunds?request=7");
});

it("can be turned off", () => {
  expect(readWorkflow("refund-request").settings.override_preferences).toBe(
    false
  );
});
