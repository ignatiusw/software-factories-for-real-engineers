import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import * as schema from "~/db/schema";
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

import { sendDueNotifications } from "~/lib/notifications.server";
import { action, loader } from "./courses.$slug.lessons.$lessonId";

let base: ReturnType<typeof seedBaseData>;
let adminId: number;
let lessonId: number;

const lessonArgs = async (userId: number, form?: Record<string, string>) => ({
  ...(await requestAs(userId, `/courses/test-course/lessons/${lessonId}`, {
    form,
  })),
  params: { slug: "test-course", lessonId: String(lessonId) },
  pattern: "/courses/:slug/lessons/:lessonId" as const,
});

const submit = async (userId: number, form: Record<string, string>) =>
  action(await lessonArgs(userId, form));

const ask = (userId: number, body = "Why does this work?") =>
  submit(userId, { intent: "create-comment", body });

const discussion = async () =>
  (await loader(await lessonArgs(base.instructor.id))).comments;

/** Sends whatever is still waiting, as the timer would a few minutes later. */
async function sendAgainLater() {
  vi.setSystemTime(Date.now() + 5 * 60_000);
  await sendDueNotifications();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  testDb = createTestDb();
  gateway = createTestKnockGateway();
  base = seedBaseData(testDb);
  adminId = testDb
    .insert(schema.users)
    .values({
      name: "Grace",
      email: "grace@example.com",
      role: schema.UserRole.Admin,
    })
    .returning()
    .get().id;
  const { id: moduleId } = testDb
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Module", position: 1 })
    .returning()
    .get();
  lessonId = testDb
    .insert(schema.lessons)
    .values({ moduleId, title: "Lesson One", position: 1 })
    .returning()
    .get().id;
  testDb
    .insert(schema.enrollments)
    .values({ userId: base.user.id, courseId: base.course.id })
    .run();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a new Question", () => {
  it("notifies the course's instructor, and nobody else", async () => {
    expect(await ask(base.user.id, "Why does **this** work?")).toEqual({
      ok: true,
    });

    const [{ id }] = await discussion();
    expect(gateway.sent).toEqual([
      {
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
        recipient: { id: base.instructor.id, email: "instructor@example.com" },
        type: "new_question",
        data: {
          commentId: id,
          threadId: id,
          courseId: base.course.id,
          authorName: "Test User",
          lessonTitle: "Lesson One",
          courseTitle: "Test Course",
          quote: "Why does this work?",
          commentPath: `/courses/test-course/lessons/${lessonId}?comment=${id}#comment-${id}`,
        },
      },
    ]);
  });

  it("notifies the instructor of an admin's Question", async () => {
    await ask(adminId);

    expect(gateway.sent).toMatchObject([
      { recipient: { id: base.instructor.id }, data: { authorName: "Grace" } },
    ]);
  });

  it("notifies nobody when the instructor asks it", async () => {
    expect(await ask(base.instructor.id)).toEqual({ ok: true });
    await sendAgainLater();

    expect(gateway.sent).toEqual([]);
  });

  it("notifies nobody when it is edited", async () => {
    await ask(base.user.id);
    const [{ id }] = await discussion();

    expect(
      await submit(base.user.id, {
        intent: "edit-comment",
        commentId: String(id),
        body: "Why does this really work?",
      })
    ).toEqual({ ok: true });
    await sendAgainLater();

    expect(gateway.sent).toHaveLength(1);
  });

  it("notifies nobody when it is refused", async () => {
    expect(await ask(base.user.id, "a".repeat(5001))).toMatchObject({
      ok: false,
    });
    await sendAgainLater();

    expect(gateway.sent).toEqual([]);
  });

  it("is posted when the send fails, and the notification is sent later", async () => {
    gateway.behavior = "fail";
    expect(await ask(base.user.id)).toEqual({ ok: true });
    await vi.waitFor(() => expect(console.error).toHaveBeenCalledOnce());

    gateway.behavior = "accept";
    await sendAgainLater();

    expect(gateway.sent).toHaveLength(2);
    expect(gateway.sent[1]).toEqual(gateway.sent[0]);
  });

  it("is posted while the send hangs", async () => {
    gateway.behavior = "hang";

    expect(await ask(base.user.id)).toEqual({ ok: true });

    expect(gateway.sent).toHaveLength(1);
    expect(await discussion()).toHaveLength(1);
  });

  it("isn't posted when the notification can't be saved", async () => {
    testDb.run(
      sql`CREATE TRIGGER refuse_save BEFORE INSERT ON pending_notifications
          BEGIN SELECT RAISE(ABORT, 'disk full'); END`
    );

    expect(await ask(base.user.id)).toMatchObject({ ok: false });

    expect(await discussion()).toEqual([]);
    expect(gateway.sent).toEqual([]);
  });
});
