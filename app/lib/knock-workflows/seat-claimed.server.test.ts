import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NotificationType } from "~/db/schema";
import type { NotificationEvent } from "~/lib/notification-events";
import { seedKnockPrefix, TEST_PREFIX } from "~/test/fake-knock";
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

const claimBy = (claimantName: string): NotificationEvent => ({
  type: NotificationType.SeatClaimed,
  data: { teamPurchaseId: 7, claimantName, courseTitle: "Q&A in Node.js" },
});

async function renderRow(claimants: string[]) {
  const sent = [];
  for (const name of claimants) sent.push(await sendToKnock(claimBy(name)));
  const row = renderWorkflow(
    "seat-claimed",
    sent.map(({ data }) => data)
  ).find((step) => step.row !== undefined);
  return { text: row?.row?.trim(), actionUrl: row?.actionUrl };
}

it("names the person when one seat was claimed, and opens the Team page", async () => {
  expect(await renderRow(["Maya"])).toEqual({
    text: "<p><strong>Maya</strong> claimed a Seat in <strong>Q&#38;A in Node.js</strong></p>",
    actionUrl: "https://cadence.test/team",
  });
});

// Knock lists at most 10 of a group's events, but counts them all.
it.each([2, 12])(
  "counts the people when %i seats were claimed",
  async (count) => {
    const claimants = Array.from({ length: count }, (_, i) => `Person ${i}`);

    expect(await renderRow(claimants)).toEqual({
      text: `<p><strong>${count} people</strong> claimed Seats in <strong>Q&#38;A in Node.js</strong></p>`,
      actionUrl: "https://cadence.test/team",
    });
  }
);

it("shows a long name in full", async () => {
  // Escaped, so what Knock would cut from `data` is longer than what was typed.
  const name = "&".repeat(100);

  expect((await renderRow([name])).text).toBe(
    `<p><strong>${"&#38;".repeat(100)}</strong> claimed a Seat in <strong>Q&#38;A in Node.js</strong></p>`
  );
});

it("waits a fixed time from the first claim, then adds one bell row and no email", async () => {
  const { workflow, data } = await sendToKnock(claimBy("Maya"));
  const { steps } = readWorkflow(workflow);

  expect(steps).toMatchObject([
    {
      type: "batch",
      settings: {
        batch_key: "data.team_purchase_id",
        batch_window_type: "fixed",
        batch_until_field_path: "vars.seat_claim_wait",
        workflow_version_mode: "latest",
      },
    },
    { type: "channel", channel_key: "in-app-feed" },
  ]);
  expect(steps).toHaveLength(2);
  expect(data.team_purchase_id).toBe(`${TEST_PREFIX}7`);
});
