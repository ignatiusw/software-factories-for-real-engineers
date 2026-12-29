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
    type: NotificationType.NewQuestion,
    data: {
      commentId: id,
      threadId: id,
      courseId: 4,
      authorName: "Maya",
      lessonTitle: "Streams & Pipes",
      courseTitle: "Q&A in Node.js",
      quote: `Question ${id}?`,
      commentPath: `/courses/node/lessons/12?comment=${id}#comment-${id}`,
      ...changes,
    },
  });

/** What the instructor gets for these events, oldest first. */
async function render(...events: Awaited<ReturnType<typeof send>>[]) {
  const steps = renderWorkflow(
    "new-question",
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

const FOOTER = `You're getting this because you teach this course. Replies to this email aren't posted to the thread.

Turn off question emails: <link>
Email settings: https://cadence.test/settings`;

it("sends the comment, Thread and course IDs, and a key to cancel the comment by", async () => {
  const { workflow, data, body } = await send(31);

  expect(workflow).toBe("new-question");
  expect(data).toMatchObject({
    comment_id: `${TEST_PREFIX}31`,
    thread_id: `${TEST_PREFIX}31`,
    course_id: `${TEST_PREFIX}4`,
  });
  expect(body).toMatchObject({ cancellation_key: `${TEST_PREFIX}31` });
});

it("shows a bell row that opens the Question", async () => {
  const { row } = await render(await send(31));

  expect(row.row?.trim()).toBe(
    "<p><strong>Maya</strong> asked a question on <strong>Streams &#38; Pipes</strong></p>"
  );
  expect(row.actionUrl).toBe(urlOf(31));
});

it("groups by course, for a time set in Knock, before the email", () => {
  const { settings, steps } = readWorkflow("new-question");

  expect(steps[1].settings).toEqual({
    batch_key: "data.course_id",
    batch_order: "asc",
    batch_window_type: "fixed",
    batch_until_field_path: "vars.comment_email_wait",
    workflow_version_mode: "latest",
  });
  // The instructor can turn these emails off.
  expect(settings.override_preferences).toBe(false);
});

it("emails one Question", async () => {
  const { email } = await render(await send(31));

  expect(email.subject).toBe("Maya asked a question on Streams & Pipes");
  expect(withoutLink(email.text)).toBe(`Cadence

Maya asked a question on Streams & Pipes, in Q&A in Node.js: "Question 31?"

View question: ${urlOf(31)}

${FOOTER}`);
  expect(email.html).toContain(
    '<strong>Maya</strong> asked a question on <strong>Streams &#38; Pipes</strong>, in Q&#38;A in Node.js: "Question 31?"'
  );
  expect(email.html).toContain(
    `<a class="button" href="${urlOf(31)}">View question</a>`
  );
  expect(email.html).toContain(
    '<a href="https://cadence.test/settings">Email settings</a>'
  );
});

it("emails several Questions together, oldest first", async () => {
  const { email } = await render(
    await send(31),
    await send(32, { authorName: "Omar", lessonTitle: "Buffers" })
  );

  expect(email.subject).toBe("2 new questions in Q&A in Node.js");
  expect(withoutLink(email.text)).toBe(`Cadence

There are 2 new questions in Q&A in Node.js:

Maya, on Streams & Pipes: "Question 31?"
View question: ${urlOf(31)}

Omar, on Buffers: "Question 32?"
View question: ${urlOf(32)}

View all questions: https://cadence.test/instructor/questions

${FOOTER}`);
  expect(email.html).toContain(
    "There are 2 new questions in <strong>Q&#38;A in Node.js</strong>:"
  );
  expect(email.html).toContain(
    `<strong>Omar</strong>, on Buffers: "Question 32?" &middot; <a href="${urlOf(32)}">View question</a>`
  );
  expect(email.html).toContain(
    '<a class="button" href="https://cadence.test/instructor/questions">View all questions</a>'
  );
});

async function sendMany(count: number) {
  const events = [];
  // One at a time, because each one replaces `fetch`.
  for (let id = 1; id <= count; id++) events.push(await send(id));
  return events;
}

it("lists 10 Questions with nothing left over", async () => {
  const { email } = await render(...(await sendMany(10)));

  expect(email.text).toContain('"Question 10?"');
  expect(email.text).not.toContain("more.");
  expect(email.html).not.toContain("more.");
});

it("lists the 10 oldest of 15 Questions, and counts the rest", async () => {
  const { email } = await render(...(await sendMany(15)));

  expect(email.subject).toBe("15 new questions in Q&A in Node.js");
  for (const body of [email.text, email.html]) {
    expect(body?.match(/"Question \d+\?"/g)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((id) => `"Question ${id}?"`)
    );
    expect(body).toContain("And 5 more.");
  }
  expect(email.text).toContain(`View question: ${urlOf(10)}

And 5 more.

View all questions:`);
});

it("shows the whole quote, however much of it needs escaping", async () => {
  const { email } = await render(await send(31, { quote: "<".repeat(200) }));

  expect(email.html).toContain(`"${"&#60;".repeat(200)}"`);
});
