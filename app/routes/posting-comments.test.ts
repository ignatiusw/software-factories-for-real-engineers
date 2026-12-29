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

import {
  action as lessonAction,
  loader as lessonLoader,
} from "./courses.$slug.lessons.$lessonId";
import {
  action as questionsAction,
  loader as questionsLoader,
} from "./instructor.questions";

const { Student, Instructor, Admin } = schema.UserRole;

let base: ReturnType<typeof seedBaseData>;
let adminId: number;
let lessonId: number;
let otherLessonId: number;

function addUser(name: string, role: schema.UserRole) {
  return testDb
    .insert(schema.users)
    .values({ name, email: `${name}@example.com`, role })
    .returning()
    .get().id;
}

function addLesson(title: string) {
  const { id: moduleId } = testDb
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: `${title} module`, position: 1 })
    .returning()
    .get();
  return testDb
    .insert(schema.lessons)
    .values({ moduleId, title, position: 1 })
    .returning()
    .get().id;
}

/** A comment that is already there, put in without going through a page. */
function addComment(
  body: string,
  { parentId, on = lessonId }: { parentId?: number; on?: number } = {}
) {
  return testDb
    .insert(schema.comments)
    .values({ userId: base.user.id, lessonId: on, parentId, body })
    .returning()
    .get().id;
}

async function argsFor(
  userId: number | null,
  path: string,
  form?: Record<string, string>
) {
  const url = `http://localhost${path}`;
  const headers = new Headers();
  if (userId !== null) {
    const setCookie = await setCurrentUserId(new Request(url), userId);
    headers.set("Cookie", setCookie.split(";")[0]);
  }
  return {
    request: new Request(url, {
      headers,
      ...(form && { method: "POST", body: new URLSearchParams(form) }),
    }),
    url: new URL(url),
    context: {} as never,
  };
}

const lessonArgs = async (
  userId: number | null,
  form?: Record<string, string>,
  id = lessonId
) => ({
  ...(await argsFor(userId, `/courses/test-course/lessons/${id}`, form)),
  params: { slug: "test-course", lessonId: String(id) },
  pattern: "/courses/:slug/lessons/:lessonId" as const,
});

const questionsArgs = async (
  userId: number | null,
  form?: Record<string, string>
) => ({
  ...(await argsFor(userId, "/instructor/questions", form)),
  params: {},
  pattern: "/instructor/questions" as const,
});

const postOnLesson = async (
  userId: number | null,
  form: Record<string, string>,
  id?: number
) =>
  lessonAction(
    await lessonArgs(userId, { intent: "create-comment", ...form }, id)
  );

const replyFromQuestions = async (
  userId: number | null,
  form: Record<string, string>
) => questionsAction(await questionsArgs(userId, { intent: "reply", ...form }));

/** The discussion as the course's instructor sees it on the lesson page. */
const discussion = async () =>
  (await lessonLoader(await lessonArgs(base.instructor.id))).comments;

const refusedWith = (status: number) => ({ init: { status } });

beforeEach(() => {
  testDb = createTestDb();
  base = seedBaseData(testDb);
  adminId = addUser("admin", Admin);
  lessonId = addLesson("Lesson One");
  otherLessonId = addLesson("Lesson Two");
  testDb
    .insert(schema.enrollments)
    .values({ userId: base.user.id, courseId: base.course.id })
    .run();
});

describe("posting from the lesson page", () => {
  it("saves a Question, without the space around it", async () => {
    expect(
      await postOnLesson(base.user.id, { body: "  Why does this work?\n" })
    ).toEqual({ ok: true });

    expect(await discussion()).toMatchObject([
      {
        body: "Why does this work?",
        author: { id: base.user.id },
        editedAt: null,
        deleted: false,
        replies: [],
      },
    ]);
  });

  it("saves a Reply under its Question", async () => {
    const questionId = addComment("Why?");

    expect(
      await postOnLesson(base.user.id, {
        body: " Because. ",
        parentId: String(questionId),
      })
    ).toEqual({ ok: true });

    expect(await discussion()).toMatchObject([
      {
        id: questionId,
        replies: [{ body: "Because.", author: { id: base.user.id } }],
      },
    ]);
  });

  it("accepts a comment of exactly 5000 characters", async () => {
    expect(
      await postOnLesson(base.user.id, { body: "a".repeat(5000) })
    ).toEqual({ ok: true });
  });

  it.each([
    ["no body", {}, "Enter a comment before posting."],
    ["only spaces", { body: "  \n " }, "Comment cannot be empty"],
    [
      "more than 5000 characters",
      { body: "a".repeat(5001) },
      "Comment must be 5000 characters or fewer",
    ],
    [
      "a parent that doesn't exist",
      { body: "Because.", parentId: "999" },
      "Parent comment not found",
    ],
  ])("refuses %s", async (_name, form, error) => {
    expect(await postOnLesson(base.user.id, form)).toEqual({
      ok: false,
      error,
    });
    expect(await discussion()).toEqual([]);
  });

  it("refuses a Reply to a Question on another lesson", async () => {
    const parentId = addComment("Why?", { on: otherLessonId });

    expect(
      await postOnLesson(base.user.id, {
        body: "Because.",
        parentId: String(parentId),
      })
    ).toEqual({
      ok: false,
      error: "Parent comment belongs to a different lesson",
    });
    expect(await discussion()).toEqual([]);
  });

  it("refuses a Reply to a Reply", async () => {
    const questionId = addComment("Why?");
    const replyId = addComment("Because.", { parentId: questionId });

    expect(
      await postOnLesson(base.user.id, {
        body: "Are you sure?",
        parentId: String(replyId),
      })
    ).toEqual({ ok: false, error: "Replies can only be one level deep" });
    expect(await discussion()).toMatchObject([{ replies: [{ id: replyId }] }]);
  });

  it("refuses a lesson that doesn't exist", async () => {
    await expect(
      postOnLesson(base.user.id, { body: "Why?" }, 999)
    ).rejects.toMatchObject(refusedWith(404));
  });

  it("lets the course's instructor and admins post without an Enrollment", async () => {
    await postOnLesson(base.instructor.id, { body: "From the instructor" });
    await postOnLesson(adminId, { body: "From an admin" });

    expect(await discussion()).toMatchObject([
      { author: { id: base.instructor.id } },
      { author: { id: adminId } },
    ]);
  });

  it("refuses anyone signed out", async () => {
    await expect(postOnLesson(null, { body: "Why?" })).rejects.toMatchObject(
      refusedWith(401)
    );
    expect(await discussion()).toEqual([]);
  });

  it.each([
    ["a student without an Enrollment", Student],
    ["another course's instructor", Instructor],
  ])("refuses %s", async (_name, role) => {
    await expect(
      postOnLesson(addUser("outsider", role), { body: "Why?" })
    ).rejects.toMatchObject(refusedWith(403));
    expect(await discussion()).toEqual([]);
  });
});

describe("replying from the Questions page", () => {
  let questionId: number;

  beforeEach(() => {
    questionId = addComment("Why?");
  });

  const reply = (userId: number | null, body = "Because.") =>
    replyFromQuestions(userId, { commentId: String(questionId), body });

  it("saves the instructor's Reply and takes the Question off the page", async () => {
    expect(await reply(base.instructor.id, "  Because.\n")).toEqual({
      ok: true,
    });

    expect(await discussion()).toMatchObject([
      {
        id: questionId,
        replies: [{ body: "Because.", author: { id: base.instructor.id } }],
      },
    ]);
    const page = await questionsLoader(await questionsArgs(base.instructor.id));
    expect(page.questions).toEqual([]);
  });

  it("saves an admin's Reply", async () => {
    expect(await reply(adminId)).toEqual({ ok: true });
    expect(await discussion()).toMatchObject([
      { replies: [{ body: "Because.", author: { id: adminId } }] },
    ]);
  });

  it.each([
    ["only spaces", "  \n ", "Comment cannot be empty"],
    [
      "more than 5000 characters",
      "a".repeat(5001),
      "Comment must be 5000 characters or fewer",
    ],
  ])("refuses %s", async (_name, body, error) => {
    expect(await reply(base.instructor.id, body)).toEqual({ ok: false, error });
    expect(await discussion()).toMatchObject([{ replies: [] }]);
  });

  it("refuses no body", async () => {
    expect(
      await replyFromQuestions(base.instructor.id, {
        commentId: String(questionId),
      })
    ).toEqual({ ok: false, error: "Enter a reply before posting." });
  });

  it("refuses a Reply to a Reply", async () => {
    const replyId = addComment("Because.", { parentId: questionId });

    expect(
      await replyFromQuestions(base.instructor.id, {
        commentId: String(replyId),
        body: "Exactly.",
      })
    ).toEqual({ ok: false, error: "Replies can only be one level deep" });
    expect(await discussion()).toMatchObject([{ replies: [{ id: replyId }] }]);
  });

  it("refuses a Question that doesn't exist", async () => {
    await expect(
      replyFromQuestions(base.instructor.id, {
        commentId: "999",
        body: "Because.",
      })
    ).rejects.toMatchObject(refusedWith(404));
  });

  it("refuses anyone signed out", async () => {
    await expect(reply(null)).rejects.toMatchObject(refusedWith(401));
    expect(await discussion()).toMatchObject([{ replies: [] }]);
  });

  it("refuses an enrolled student", async () => {
    await expect(reply(base.user.id)).rejects.toMatchObject(refusedWith(403));
    expect(await discussion()).toMatchObject([{ replies: [] }]);
  });

  it("refuses another course's instructor", async () => {
    await expect(
      reply(addUser("outsider", Instructor))
    ).rejects.toMatchObject(refusedWith(403));
    expect(await discussion()).toMatchObject([{ replies: [] }]);
  });
});
