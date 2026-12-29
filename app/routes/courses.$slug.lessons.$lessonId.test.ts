import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "~/db/schema";
import { setCurrentUserId } from "~/lib/session";
import { createTestDb, seedBaseData } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import { action, loader } from "./courses.$slug.lessons.$lessonId";

// Everything a visitor would be paying for. None of it may appear anywhere in
// the data for someone without access, whatever field it is under.
const PAID_CONTENT = [
  "Secret lesson text",
  "https://youtube.example/secret-video",
  "https://github.example/secret-code",
  "Secret quiz question",
  "Secret quiz option",
];

let base: ReturnType<typeof seedBaseData>;
let lesson: typeof schema.lessons.$inferSelect;
let quiz: ReturnType<typeof addQuiz>;

function addLesson(courseId: number) {
  const mod = testDb
    .insert(schema.modules)
    .values({ courseId, title: "Module One", position: 1 })
    .returning()
    .get();
  return testDb
    .insert(schema.lessons)
    .values({
      moduleId: mod.id,
      title: "Lesson One",
      content: "Secret lesson text",
      videoUrl: "https://youtube.example/secret-video",
      githubRepoUrl: "https://github.example/secret-code",
      position: 1,
      durationMinutes: 12,
    })
    .returning()
    .get();
}

function addQuiz(lessonId: number) {
  const quiz = testDb
    .insert(schema.quizzes)
    .values({ lessonId, title: "Quiz", passingScore: 0.7 })
    .returning()
    .get();
  const question = testDb
    .insert(schema.quizQuestions)
    .values({
      quizId: quiz.id,
      questionText: "Secret quiz question",
      questionType: schema.QuestionType.MultipleChoice,
      position: 1,
    })
    .returning()
    .get();
  const option = testDb
    .insert(schema.quizOptions)
    .values({
      questionId: question.id,
      optionText: "Secret quiz option",
      isCorrect: true,
    })
    .returning()
    .get();
  return { quiz, question, option };
}

function enroll() {
  testDb
    .insert(schema.enrollments)
    .values({ userId: base.user.id, courseId: base.course.id })
    .run();
}

/** Enrolled, but only able to view the course from India. */
function buyAtIndianDiscount() {
  testDb
    .update(schema.courses)
    .set({ price: 7900, pppEnabled: true })
    .where(eq(schema.courses.id, base.course.id))
    .run();
  enroll();
  testDb
    .insert(schema.purchases)
    .values({
      userId: base.user.id,
      courseId: base.course.id,
      amountPaid: 3950,
      country: "IN",
    })
    .run();
}

async function routeArgs(
  userId: number | null,
  init: { country?: string; form?: Record<string, string>; search?: string } = {}
) {
  const url = `http://localhost/courses/test-course/lessons/${lesson.id}${init.search ?? ""}`;
  const headers = new Headers();
  if (userId !== null) {
    const setCookie = await setCurrentUserId(new Request(url), userId);
    headers.set("Cookie", setCookie.split(";")[0]);
  }
  if (init.country) headers.set("CF-IPCountry", init.country);
  const request = new Request(url, {
    headers,
    ...(init.form && {
      method: "POST",
      body: new URLSearchParams(init.form),
    }),
  });
  return {
    request,
    url: new URL(url),
    params: { slug: "test-course", lessonId: String(lesson.id) },
    pattern: "/courses/:slug/lessons/:lessonId" as const,
    context: {} as never,
  };
}

const load = async (userId: number | null, country?: string) =>
  loader(await routeArgs(userId, { country }));

function expectNoPaidContent(page: unknown) {
  const sent = JSON.stringify(page);
  for (const secret of PAID_CONTENT) expect(sent).not.toContain(secret);
}

function expectAllPaidContent(page: unknown) {
  const sent = JSON.stringify(page);
  for (const secret of PAID_CONTENT) expect(sent).toContain(secret);
}

beforeEach(() => {
  testDb = createTestDb();
  base = seedBaseData(testDb);
  lesson = addLesson(base.course.id);
  quiz = addQuiz(lesson.id);
});

describe("what the lesson page sends to someone without access", () => {
  it("holds the content back from a signed-out visitor", async () => {
    expectNoPaidContent(await load(null));
  });

  it("holds the content back from a student without an enrollment", async () => {
    expectNoPaidContent(await load(base.user.id));
  });

  it("holds the content back once a student's enrollment has ended", async () => {
    enroll();
    await load(base.user.id);
    testDb
      .delete(schema.enrollments)
      .where(eq(schema.enrollments.userId, base.user.id))
      .run();

    expectNoPaidContent(await load(base.user.id));
  });

  it("holds the content back from a student blocked by country", async () => {
    buyAtIndianDiscount();

    const page = await load(base.user.id, "US");

    expect(page.pppBlocked).toBe(true);
    expectNoPaidContent(page);
  });

  it("still names the lesson, its length and the course outline", async () => {
    expect(await load(null)).toMatchObject({
      canViewContent: false,
      lesson: { title: "Lesson One", durationMinutes: 12 },
      curriculum: [
        { title: "Module One", lessons: [{ title: "Lesson One" }] },
      ],
    });
  });
});

describe("what the lesson page sends to someone with access", () => {
  it("gives an enrolled student everything", async () => {
    enroll();
    expectAllPaidContent(await load(base.user.id));
  });

  it("gives the course's instructor everything without an enrollment", async () => {
    expectAllPaidContent(await load(base.instructor.id));
  });

  it("gives an admin everything without an enrollment", async () => {
    const admin = testDb
      .insert(schema.users)
      .values({
        name: "Test Admin",
        email: "admin@example.com",
        role: schema.UserRole.Admin,
      })
      .returning()
      .get();
    expectAllPaidContent(await load(admin.id));
  });
});

describe("opening a comment from a link", () => {
  function addComment(values: Partial<typeof schema.comments.$inferInsert> = {}) {
    return testDb
      .insert(schema.comments)
      .values({
        userId: base.instructor.id,
        lessonId: lesson.id,
        body: "A comment",
        ...values,
      })
      .returning()
      .get();
  }

  function deleteComment(id: number) {
    testDb
      .update(schema.comments)
      .set({ deletedAt: "2026-01-01T00:00:00.000Z" })
      .where(eq(schema.comments.id, id))
      .run();
  }

  const open = async (
    userId: number | null,
    comment: number | string,
    country?: string
  ) =>
    loader(await routeArgs(userId, { country, search: `?comment=${comment}` }));

  it("says a deleted Question was deleted, and shows the rest", async () => {
    enroll();
    const question = addComment();
    const other = addComment();
    deleteComment(question.id);

    expect(await open(base.user.id, question.id)).toMatchObject({
      discussionNotice: "deleted",
      comments: [{ id: other.id }],
    });
  });

  it("says a deleted Reply was deleted", async () => {
    enroll();
    const question = addComment();
    const reply = addComment({ parentId: question.id });
    deleteComment(reply.id);

    expect(await open(base.user.id, reply.id)).toMatchObject({
      discussionNotice: "deleted",
      comments: [{ id: question.id }],
    });
  });

  it("says a deleted Question was deleted while its Replies still show", async () => {
    enroll();
    const question = addComment();
    const reply = addComment({ parentId: question.id });
    deleteComment(question.id);

    expect(await open(base.user.id, question.id)).toMatchObject({
      discussionNotice: "deleted",
      comments: [{ id: question.id, replies: [{ id: reply.id }] }],
    });
    expect((await open(base.user.id, reply.id)).discussionNotice).toBeNull();
  });

  it("shows no notice for a Question or a Reply that is still there", async () => {
    enroll();
    const question = addComment();
    const reply = addComment({ parentId: question.id });

    expect((await open(base.user.id, question.id)).discussionNotice).toBeNull();
    expect((await open(base.user.id, reply.id)).discussionNotice).toBeNull();
  });

  it.each([
    ["a student without an enrollment", () => base.user.id, "no-access"],
    ["a signed-out visitor", () => null, "signed-out"],
  ])(
    "gives %s one answer whether or not the comment exists",
    async (_who, userId, discussionNotice) => {
      const comment = addComment();
      const whileItExists = await open(userId(), comment.id);
      deleteComment(comment.id);
      const onceDeleted = await open(userId(), comment.id);
      const neverExisted = await open(userId(), 999);

      expect(whileItExists).toMatchObject({ discussionNotice, comments: [] });
      expect(onceDeleted).toEqual(whileItExists);
      expect(neverExisted).toEqual(whileItExists);
    }
  );

  it("leaves a student blocked by country on Access Restricted", async () => {
    buyAtIndianDiscount();

    expect(await open(base.user.id, addComment().id, "US")).toMatchObject({
      pppBlocked: true,
      discussionNotice: null,
      comments: [],
    });
  });

  it.each(["", "abc", "0", "-1", "1.5", "1e999"])(
    "ignores the invalid ID %j",
    async (id) => {
      const comment = addComment();
      expect((await open(null, id)).discussionNotice).toBeNull();
      expect((await open(base.user.id, id)).discussionNotice).toBeNull();
      enroll();
      expect(await open(base.user.id, id)).toMatchObject({
        discussionNotice: null,
        comments: [{ id: comment.id }],
      });
    }
  );

  it("shows no notice to anyone who didn't follow a link", async () => {
    deleteComment(addComment().id);
    expect((await load(null)).discussionNotice).toBeNull();
    expect((await load(base.user.id)).discussionNotice).toBeNull();
    enroll();
    expect((await load(base.user.id)).discussionNotice).toBeNull();
  });
});

describe("what a person can do from the lesson page", () => {
  const submit = async (
    userId: number | null,
    { quiz: { id }, question, option }: ReturnType<typeof addQuiz>,
    country?: string
  ) =>
    action(
      await routeArgs(userId, {
        country,
        form: {
          intent: "submit-quiz",
          quizId: String(id),
          [`question-${question.id}`]: String(option.id),
        },
      })
    );

  it("scores a quiz for an enrolled student", async () => {
    enroll();
    expect(await submit(base.user.id, quiz)).toMatchObject({
      quizResult: { totalCorrect: 1, passed: true },
    });
  });

  it("refuses to score a quiz for a student without an enrollment", async () => {
    await expect(submit(base.user.id, quiz)).rejects.toMatchObject({
      init: { status: 403 },
    });
  });

  it("refuses to score a quiz for a signed-out visitor", async () => {
    await expect(submit(null, quiz)).rejects.toMatchObject({
      init: { status: 401 },
    });
  });

  it("refuses to score a quiz for a student blocked by country", async () => {
    buyAtIndianDiscount();
    await expect(submit(base.user.id, quiz, "US")).rejects.toMatchObject({
      init: { status: 403 },
    });
  });

  it("refuses to complete a lesson for a student without an enrollment", async () => {
    await expect(
      action(await routeArgs(base.user.id, { form: { intent: "mark-complete" } }))
    ).rejects.toMatchObject({ init: { status: 403 } });
  });

  // An enrollment in one course must not open another by mixing up the ids.
  describe("with an enrollment in this course only", () => {
    let otherLesson: typeof schema.lessons.$inferSelect;

    beforeEach(() => {
      enroll();
      const otherCourse = testDb
        .insert(schema.courses)
        .values({
          title: "Other Course",
          slug: "other-course",
          description: "Another course",
          salesCopy: "Another course",
          instructorId: base.instructor.id,
          categoryId: base.category.id,
          status: schema.CourseStatus.Published,
        })
        .returning()
        .get();
      otherLesson = addLesson(otherCourse.id);
    });

    it("refuses to score another course's quiz", async () => {
      await expect(
        submit(base.user.id, addQuiz(otherLesson.id))
      ).rejects.toMatchObject({ init: { status: 404 } });
    });

    it("refuses to act on another course's lesson", async () => {
      lesson = otherLesson;
      await expect(
        action(
          await routeArgs(base.user.id, { form: { intent: "mark-complete" } })
        )
      ).rejects.toMatchObject({ init: { status: 404 } });
    });
  });
});
