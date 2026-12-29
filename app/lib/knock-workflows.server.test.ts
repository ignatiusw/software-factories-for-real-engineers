import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NotificationType } from "~/db/schema";
import { OPTIONAL_EMAIL_TYPES } from "~/lib/email-choices";
import { WORKFLOWS } from "~/lib/knock-workflow-keys";
import { readNotificationSettings } from "~/lib/notification-settings.server";
import { createTurnOffLinks } from "~/lib/turn-off-links.server";
import { ALL_SETTINGS, seedKnockPrefix } from "~/test/fake-knock";
import {
  readWorkflow,
  renderWorkflow,
  sendToKnock,
  workflowKeys,
} from "~/test/knock-files";
import { NOTIFICATION_EXAMPLES } from "~/test/notification-examples";
import { createTestDb } from "~/test/setup";

// Checks that every type fits its files in knock/workflows. Add examples of a
// new type to ~/test/notification-examples, and test its wording in a file of
// its own, next to its code in ./knock-workflows.

const settings = readNotificationSettings(ALL_SETTINGS);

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

it("has a workflow in knock/ for each type, and no others", async () => {
  for (const type of Object.values(NotificationType)) {
    const { workflow } = await sendToKnock(NOTIFICATION_EXAMPLES[type][0]);
    expect(workflow).toBe(WORKFLOWS[type]);
  }

  expect(workflowKeys()).toEqual(Object.values(WORKFLOWS).sort());
});

it("lets people turn off the emails that Settings offers, and no others", async () => {
  const canTurnOff: NotificationType[] = [];
  for (const type of Object.values(NotificationType)) {
    const { workflow } = await sendToKnock(NOTIFICATION_EXAMPLES[type][0]);
    const { settings, steps } = readWorkflow(workflow);
    const hasEmail = steps.some((step) => step.template?.subject);
    if (hasEmail && !settings.override_preferences) canTurnOff.push(type);
  }

  expect([...OPTIONAL_EMAIL_TYPES].sort()).toEqual(canTurnOff.sort());
});

const TURN_OFF_LABELS: Partial<Record<NotificationType, string>> = {
  [NotificationType.NewReply]: "Turn off reply emails",
  [NotificationType.NewQuestion]: "Turn off question emails",
  [NotificationType.RefundRequest]: "Turn off refund request emails",
};

const cases = Object.values(NOTIFICATION_EXAMPLES).flatMap((examples) =>
  examples.map((event, index) => ({ type: event.type, index, event }))
);

describe.each(cases)("$type, example $index", ({ event }) => {
  it("is sent as flat text, numbers and booleans", async () => {
    const { data } = await sendToKnock(event);

    for (const value of Object.values(data)) {
      expect(["string", "number", "boolean"]).toContain(typeof value);
    }
  });

  it("has everything its workflow uses", async () => {
    const { workflow, data } = await sendToKnock(event);

    // Throws if a template uses something that wasn't sent.
    renderWorkflow(workflow, [data]);
    renderWorkflow(workflow, [data, data]);

    for (const { settings } of readWorkflow(workflow).steps) {
      const batchKey = settings?.batch_key;
      if (typeof batchKey === "string") {
        expect(data).toHaveProperty(batchKey.replace(/^data\./, ""));
      }
    }
  });

  it.each([{ knockEscapes: false }, { knockEscapes: true }])(
    "shows what people type as plain text: $knockEscapes",
    async ({ knockEscapes }) => {
      const { workflow, data } = await sendToKnock(event);

      for (const events of [[data], [data, data]]) {
        for (const step of renderWorkflow(workflow, events, { knockEscapes })) {
          const html = `${step.html ?? ""}${step.row ?? ""}`;
          expect(html).not.toMatch(/<img|<b>|<strong>C|href="[^"]*evil/);
        }
      }
    }
  );

  const label = TURN_OFF_LABELS[event.type];

  if (label)
    it("has a link that turns off this email", async () => {
      const { workflow, data } = await sendToKnock(event);
      const url = String(data.turn_off_url);

      // It names the recipient, not whoever caused the event.
      const token = url.replace("https://cadence.test/turn-off-emails/", "");
      expect(createTurnOffLinks(settings).read(token)).toEqual({
        userId: 1,
        type: event.type,
      });
      // Knock may cut anything over 256 characters. This leaves room for a long
      // web address and a big user ID.
      expect(url.length).toBeLessThan(120);

      for (const events of [[data], [data, data]]) {
        const email = renderWorkflow(workflow, events).at(-1);
        expect(email?.html).toContain(`<a href="${url}">${label}</a>`);
        expect(email?.text).toContain(`${label}: ${url}\n`);
        // https://www.rfc-editor.org/rfc/rfc8058#section-8.1
        expect(JSON.parse(String(email?.overrides.json_overrides))).toEqual({
          headers: {
            "List-Unsubscribe": `<${url}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        });
      }
    });
  else
    it("has no link or button to turn it off", async () => {
      const { workflow, data } = await sendToKnock(event);

      expect(JSON.stringify(data)).not.toContain("turn-off-emails");
      for (const step of renderWorkflow(workflow, [data])) {
        expect(step.overrides).not.toHaveProperty("json_overrides");
        expect(`${step.html}${step.text}`).not.toMatch(/turn off/i);
      }
    });

  it("sends its email from Cadence, with a plain-text version", async () => {
    const { workflow, data } = await sendToKnock(event);

    const emails = renderWorkflow(workflow, [data]).filter(
      (step) => step.subject !== undefined
    );
    for (const email of emails) {
      expect(email.overrides).toMatchObject({
        from_name: "Cadence",
        from_address: "notifications@mail.cadence.test",
        reply_to_address: "support@cadence.test",
        link_tracking: false,
        open_tracking: false,
      });
      expect(email.html).toMatch(/^<!doctype html>/i);
      expect(email.text).toMatch(/^Cadence\n/);
    }
  });
});
