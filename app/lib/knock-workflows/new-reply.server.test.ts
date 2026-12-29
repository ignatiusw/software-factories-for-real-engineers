import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NotificationType } from "~/db/schema";
import type { CommentNotificationData } from "~/lib/notification-events";
import { seedKnockPrefix, TEST_PREFIX } from "~/test/fake-knock";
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

const send = (id: number, changes: Partial<CommentNotificationData> = {}) =>
  sendToKnock({
    type: NotificationType.NewReply,
    data: {
      commentId: id,
      threadId: 30,
      courseId: 4,
      authorName: "Maya",
      lessonTitle: "Streams & Pipes",
      courseTitle: "Q&A in Node.js",
      quote: `Reply ${id}.`,
      commentPath: `/courses/node/lessons/12?comment=${id}#comment-${id}`,
      ...changes,
    },
  });

/** What someone in the Thread gets for these events, oldest first. */
async function render(...events: Awaited<ReturnType<typeof send>>[]) {
  const steps = renderWorkflow(
    "new-reply",
    events.map((event) => event.data)
  );
  expect(steps.map((step) => step.type)).toEqual([
    "channel",
    "batch",
    "channel",
  ]);
  const [row, , email] = steps;
  return { row, email };
}

const urlOf = (id: number) =>
  `https://cadence.test/courses/node/lessons/12?comment=${id}#comment-${id}`;

const FOOTER = `You're getting this because you commented in this thread. Replies to this email aren't posted to the thread.

Turn off reply emails: <link>
Email settings: https://cadence.test/settings`;

it("sends the Reply, Thread and course IDs, and a key to cancel the Reply by", async () => {
  const { workflow, data, body } = await send(31);

  expect(workflow).toBe("new-reply");
  expect(data).toMatchObject({
    comment_id: `${TEST_PREFIX}31`,
    thread_id: `${TEST_PREFIX}30`,
    course_id: `${TEST_PREFIX}4`,
  });
  expect(body).toMatchObject({ cancellation_key: `${TEST_PREFIX}31` });
});

it("shows a bell row that opens the Reply", async () => {
  const { row } = await render(await send(31));

  expect(row.row?.trim()).toBe(
    "<p><strong>Maya</strong> replied in a thread on <strong>Streams &#38; Pipes</strong></p>"
  );
  expect(row.actionUrl).toBe(urlOf(31));
});

it("groups by Thread, for a time set in Knock, before the email", () => {
  const { settings, steps } = readWorkflow("new-reply");

  expect(steps[1].settings).toEqual({
    batch_key: "data.thread_id",
    batch_order: "asc",
    batch_window_type: "fixed",
    batch_until_field_path: "vars.comment_email_wait",
    workflow_version_mode: "latest",
  });
  // People can turn these emails off.
  expect(settings.override_preferences).toBe(false);
});

it("emails one Reply", async () => {
  const { email } = await render(await send(31));

  expect(email.subject).toBe("Maya replied in a thread on Streams & Pipes");
  expect(withoutLink(email.text)).toBe(`Cadence

Maya replied in a thread on Streams & Pipes, in Q&A in Node.js: "Reply 31."

View reply: ${urlOf(31)}

${FOOTER}`);
  expect(email.html).toContain(
    '<strong>Maya</strong> replied in a thread on <strong>Streams &#38; Pipes</strong>, in Q&#38;A in Node.js: "Reply 31."'
  );
  expect(email.html).toContain(
    `<a class="button" href="${urlOf(31)}">View reply</a>`
  );
  expect(email.html).toContain(
    '<a href="https://cadence.test/settings">Email settings</a>'
  );
});

it("emails several Replies together, oldest first", async () => {
  const { email } = await render(
    await send(31),
    await send(32, { authorName: "Omar" })
  );

  expect(email.subject).toBe("2 new replies in a thread on Streams & Pipes");
  // "View thread" opens the oldest of them, which works even if the Question
  // has been deleted.
  expect(withoutLink(email.text)).toBe(`Cadence

There are 2 new replies in a thread on Streams & Pipes, in Q&A in Node.js:

Maya: "Reply 31."
View reply: ${urlOf(31)}

Omar: "Reply 32."
View reply: ${urlOf(32)}

View thread: ${urlOf(31)}

${FOOTER}`);
  expect(email.html).toContain(
    "There are 2 new replies in a thread on <strong>Streams &#38; Pipes</strong>, in Q&#38;A in Node.js:"
  );
  expect(email.html).toContain(
    `<strong>Omar</strong>: "Reply 32." &middot; <a href="${urlOf(32)}">View reply</a>`
  );
  expect(email.html).toContain(
    `<a class="button" href="${urlOf(31)}">View thread</a>`
  );
});

async function sendMany(count: number) {
  const events = [];
  // One at a time, because each one replaces `fetch`.
  for (let id = 1; id <= count; id++) events.push(await send(id));
  return events;
}

it("lists 10 Replies with nothing left over", async () => {
  const { email } = await render(...(await sendMany(10)));

  expect(email.text).toContain('"Reply 10."');
  expect(email.text).not.toContain("more.");
  expect(email.html).not.toContain("more.");
});

it("lists the 10 oldest of 15 Replies, and counts the rest", async () => {
  const { email } = await render(...(await sendMany(15)));

  expect(email.subject).toBe("15 new replies in a thread on Streams & Pipes");
  for (const body of [email.text, email.html]) {
    expect(body?.match(/"Reply \d+\."/g)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((id) => `"Reply ${id}."`)
    );
    expect(body).toContain("And 5 more.");
  }
  expect(email.text).toContain(`View reply: ${urlOf(10)}

And 5 more.

View thread:`);
});

it("shows the whole quote, however much of it needs escaping", async () => {
  const { email } = await render(await send(31, { quote: "<".repeat(200) }));

  expect(email.html).toContain(`"${"&#60;".repeat(200)}"`);
});
