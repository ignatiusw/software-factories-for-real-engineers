import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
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

import { sendDueNotifications } from "~/lib/send-notifications.server";
import { action, loader } from "./courses.$slug.lessons.$lessonId";
import { action as questionsAction } from "./instructor.questions";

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

const deleteAs = (userId: number, commentId: number) =>
  submit(userId, { intent: "delete-comment", commentId: String(commentId) });

/** Someone new who can post on the course. */
function addStudent(name: string) {
  const { id } = testDb
    .insert(schema.users)
    .values({
      name,
      email: `${name.toLowerCase()}@example.com`,
      role: schema.UserRole.Student,
    })
    .returning()
    .get();
  testDb
    .insert(schema.enrollments)
    .values({ userId: id, courseId: base.course.id })
    .run();
  return id;
}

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

describe("a new Reply", () => {
  let questionId: number;

  const endEnrollment = (userId: number) =>
    testDb
      .delete(schema.enrollments)
      .where(
        and(
          eq(schema.enrollments.userId, userId),
          eq(schema.enrollments.courseId, base.course.id)
        )
      )
      .run();

  const replyOnLesson = (userId: number, body = "Try this.") =>
    submit(userId, {
      intent: "create-comment",
      parentId: String(questionId),
      body,
    });

  const replyOnQuestionsPage = async (userId: number, body = "Try this.") =>
    questionsAction({
      ...(await requestAs(userId, "/instructor/questions", {
        form: { intent: "reply", commentId: String(questionId), body },
      })),
      params: {},
      pattern: "/instructor/questions",
    });

  const replies = async () =>
    (await discussion()).find(({ id }) => id === questionId)?.replies ?? [];

  /** Who has been notified since the last `gateway.sent.length = 0`. */
  const notified = () =>
    gateway.sent.map(({ recipient }) => recipient.id).sort((a, b) => a - b);

  const ids = (...userIds: number[]) => userIds.sort((a, b) => a - b);

  beforeEach(async () => {
    await ask(base.user.id);
    [{ id: questionId }] = await discussion();
    gateway.sent.length = 0;
  });

  // Only the instructor and admins can post from the Questions page.
  describe.each([
    { page: "the lesson page", reply: replyOnLesson },
    { page: "the Questions page", reply: replyOnQuestionsPage },
  ])("from $page", ({ reply }) => {
    it("notifies the person who asked, with a link to the Reply", async () => {
      expect(await reply(base.instructor.id, "Try **this**.")).toEqual({
        ok: true,
      });

      const [{ id }] = await replies();
      expect(gateway.sent).toEqual([
        {
          idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
          recipient: { id: base.user.id, email: "test@example.com" },
          type: "new_reply",
          data: {
            commentId: id,
            threadId: questionId,
            courseId: base.course.id,
            authorName: "Test Instructor",
            lessonTitle: "Lesson One",
            courseTitle: "Test Course",
            quote: "Try this.",
            commentPath: `/courses/test-course/lessons/${lessonId}?comment=${id}#comment-${id}`,
          },
        },
      ]);
    });

    it("notifies each person in the Thread once, but not its author", async () => {
      const omar = addStudent("Omar");
      await replyOnLesson(omar);
      await replyOnLesson(omar);
      await replyOnLesson(base.user.id);
      await replyOnLesson(adminId);
      gateway.sent.length = 0;

      await reply(adminId);

      expect(notified()).toEqual(ids(base.user.id, omar));
    });

    it("notifies the instructor and admins only once they join", async () => {
      await reply(adminId);
      expect(notified()).toEqual([base.user.id]);

      await replyOnLesson(base.instructor.id);
      gateway.sent.length = 0;
      await reply(adminId);
      expect(notified()).toEqual(ids(base.user.id, base.instructor.id));

      gateway.sent.length = 0;
      await reply(base.instructor.id);
      expect(notified()).toEqual(ids(base.user.id, adminId));
    });

    it("leaves out people whose only comments are deleted", async () => {
      const omar = addStudent("Omar");
      const lena = addStudent("Lena");
      await replyOnLesson(omar);
      await replyOnLesson(lena);
      await replyOnLesson(lena);
      const [omars, lenas] = await replies();
      await deleteAs(omar, omars.id);
      await deleteAs(lena, lenas.id);
      gateway.sent.length = 0;

      await reply(base.instructor.id);

      expect(notified()).toEqual(ids(base.user.id, lena));
    });

    it("leaves out the person who asked if they deleted the Question", async () => {
      const omar = addStudent("Omar");
      await replyOnLesson(omar);
      await deleteAs(base.user.id, questionId);
      gateway.sent.length = 0;

      await reply(base.instructor.id);

      expect(notified()).toEqual([omar]);
    });

    it("leaves out people whose Enrollment has ended", async () => {
      const omar = addStudent("Omar");
      await replyOnLesson(omar);
      endEnrollment(omar);
      gateway.sent.length = 0;

      await reply(base.instructor.id);

      expect(notified()).toEqual([base.user.id]);
    });

    it("leaves out people enrolled only in another course", async () => {
      const { id: otherCourseId } = testDb
        .insert(schema.courses)
        .values({
          title: "Other Course",
          slug: "other-course",
          description: "Another course",
          salesCopy: "Sales copy.",
          instructorId: base.instructor.id,
          categoryId: base.category.id,
          status: schema.CourseStatus.Published,
        })
        .returning()
        .get();
      endEnrollment(base.user.id);
      testDb
        .insert(schema.enrollments)
        .values({ userId: base.user.id, courseId: otherCourseId })
        .run();

      await reply(base.instructor.id);

      expect(notified()).toEqual([]);
    });

    it("leaves out people in the lesson's other Threads", async () => {
      const omar = addStudent("Omar");
      await ask(omar);
      gateway.sent.length = 0;

      await reply(base.instructor.id);

      expect(notified()).toEqual([base.user.id]);
    });

    it("isn't posted when a notification can't be saved", async () => {
      testDb.run(
        sql`CREATE TRIGGER refuse_save BEFORE INSERT ON pending_notifications
            BEGIN SELECT RAISE(ABORT, 'disk full'); END`
      );

      expect(await reply(base.instructor.id)).toMatchObject({ ok: false });

      expect(await replies()).toEqual([]);
      expect(gateway.sent).toEqual([]);
    });
  });

  it("from a student notifies everyone else who has joined", async () => {
    await replyOnLesson(base.instructor.id);
    await replyOnLesson(adminId);
    gateway.sent.length = 0;

    await replyOnLesson(base.user.id, "That didn't work.");

    expect(notified()).toEqual(ids(base.instructor.id, adminId));
  });

  it("notifies nobody when it is edited", async () => {
    await replyOnLesson(base.instructor.id);
    const [{ id }] = await replies();
    gateway.sent.length = 0;

    expect(
      await submit(base.instructor.id, {
        intent: "edit-comment",
        commentId: String(id),
        body: "Try that instead.",
      })
    ).toEqual({ ok: true });
    await sendAgainLater();

    expect(gateway.sent).toEqual([]);
  });
});

describe("deleting a comment", () => {
  let omar: number;
  let questionId: number;
  let replyId: number;

  const reply = (userId: number, parentId: number) =>
    submit(userId, {
      intent: "create-comment",
      parentId: String(parentId),
      body: "Try this.",
    });

  /** What became of everyone's bell row and waiting email about a comment. */
  const rowsAbout = (commentId: number) =>
    gateway.rows
      .filter((row) => row.data.comment_id === String(commentId))
      .map(({ recipientId, archived, emailCancelled }) => ({
        recipientId,
        archived,
        emailCancelled,
      }))
      .sort((a, b) => a.recipientId - b.recipientId);

  const row = (recipientId: number, withdrawn: boolean) => ({
    recipientId,
    archived: withdrawn,
    emailCancelled: withdrawn,
  });

  /** The Reply's rows: one for the person who asked, one for the instructor. */
  const rowsForBoth = (withdrawn: boolean) =>
    [base.user.id, base.instructor.id]
      .sort((a, b) => a - b)
      .map((id) => row(id, withdrawn));

  const waiting = () =>
    testDb
      .select()
      .from(schema.pendingNotifications)
      .all()
      .map((pending) => pending.commentId);

  // A Question that the instructor was told about, and Omar's Reply, which the
  // person who asked and the instructor were told about.
  beforeEach(async () => {
    omar = addStudent("Omar");
    await ask(base.user.id);
    [{ id: questionId }] = await discussion();
    await reply(base.instructor.id, questionId);
    await reply(omar, questionId);
    const [{ replies }] = await discussion();
    replyId = replies[1].id;
    await vi.waitFor(() => expect(waiting()).toEqual([]));
  });

  it.each([
    { who: "its author", userId: () => omar },
    { who: "the instructor", userId: () => base.instructor.id },
    { who: "an admin", userId: () => adminId },
  ])(
    "withdraws it from everyone notified when $who deletes it",
    async ({ userId }) => {
      expect(await deleteAs(userId(), replyId)).toEqual({ ok: true });

      await vi.waitFor(() =>
        expect(rowsAbout(replyId)).toEqual(rowsForBoth(true))
      );
      expect(rowsAbout(questionId)).toEqual([row(base.instructor.id, false)]);
      expect(console.error).not.toHaveBeenCalled();
    }
  );

  it("leaves a deleted Question's Replies alone", async () => {
    await deleteAs(base.user.id, questionId);

    await vi.waitFor(() =>
      expect(rowsAbout(questionId)).toEqual([row(base.instructor.id, true)])
    );
    expect(rowsAbout(replyId)).toEqual(rowsForBoth(false));
  });

  it("skips what is still waiting to be retried, and deletes it", async () => {
    gateway.behavior = "fail";
    await ask(base.user.id, "Deleted");
    await ask(base.user.id, "Kept");
    await vi.waitFor(() => expect(console.error).toHaveBeenCalledTimes(2));
    const [deleted, kept] = waiting();
    if (!deleted) throw new Error("The first Question isn't waiting.");
    gateway.behavior = "accept";
    gateway.sent.length = 0;

    await deleteAs(base.user.id, deleted);
    await sendAgainLater();

    expect(gateway.sent).toMatchObject([{ data: { commentId: kept } }]);
    expect(waiting()).toEqual([]);
  });

  it("archives the rows even if the emails can't be cancelled", async () => {
    gateway.cancelBehavior = "fail";

    expect(await deleteAs(omar, replyId)).toEqual({ ok: true });

    await vi.waitFor(() =>
      expect(console.error).toHaveBeenCalledExactlyOnceWith(
        expect.stringContaining(`comment ${replyId}`),
        expect.any(AggregateError)
      )
    );
    expect(rowsAbout(replyId)).toMatchObject([
      { archived: true, emailCancelled: false },
      { archived: true, emailCancelled: false },
    ]);
  });

  it("cancels the emails even if the rows can't be archived, and tries once", async () => {
    gateway.rowBehavior = "fail";

    expect(await deleteAs(omar, replyId)).toEqual({ ok: true });

    await vi.waitFor(() => expect(console.error).toHaveBeenCalledOnce());
    const [{ replies }] = await discussion();
    expect(replies.map(({ id }) => id)).not.toContain(replyId);

    gateway.rowBehavior = "accept";
    await sendAgainLater();
    await deleteAs(omar, replyId);
    await sendAgainLater();
    expect(rowsAbout(replyId)).toMatchObject([
      { archived: false, emailCancelled: true },
      { archived: false, emailCancelled: true },
    ]);
  });

  it("doesn't wait for Knock", async () => {
    gateway.rowBehavior = "hang";
    gateway.cancelBehavior = "hang";

    expect(await deleteAs(omar, replyId)).toEqual({ ok: true });

    const [{ replies }] = await discussion();
    expect(replies.map(({ id }) => id)).not.toContain(replyId);
  });

  it("changes no rows when the search finds none", async () => {
    gateway.rows.length = 0;

    expect(await deleteAs(omar, replyId)).toEqual({ ok: true });
    await sendAgainLater();

    // One search for each workflow about comments, and nothing after it.
    expect(gateway.rowCalls).toBe(2);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("withdraws nothing when the person may not delete it", async () => {
    expect(await deleteAs(base.user.id, replyId)).toMatchObject({ ok: false });
    await sendAgainLater();

    expect(gateway.rowCalls).toBe(0);
    expect(rowsAbout(replyId)).toMatchObject([
      { archived: false, emailCancelled: false },
      { archived: false, emailCancelled: false },
    ]);
  });
});
