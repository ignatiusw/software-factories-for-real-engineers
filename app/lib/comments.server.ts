import { eq } from "drizzle-orm";
import { db } from "~/db";
import { comments, courses, lessons, modules } from "~/db/schema";
import {
  saveQuestionNotification,
  saveReplyNotifications,
} from "~/lib/save-notifications.server";
import { sendDueNotificationsInBackground } from "~/lib/send-notifications.server";
import { MIN_COMMENT_LENGTH, MAX_COMMENT_LENGTH } from "~/lib/comments";

// ─── Comments ───
// The one place a Question or Reply is created, whichever page it is posted
// from. See GLOSSARY.md for the language.
//
// Uses positional parameters (project convention).

export function getCommentById(commentId: number) {
  return db.select().from(comments).where(eq(comments.id, commentId)).get();
}

export function getCourseForLesson(lessonId: number) {
  return db
    .select({
      courseId: courses.id,
      courseTitle: courses.title,
      courseSlug: courses.slug,
      instructorId: courses.instructorId,
    })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .innerJoin(courses, eq(modules.courseId, courses.id))
    .where(eq(lessons.id, lessonId))
    .get();
}

/** Returns the body as it should be saved, or throws if it can't be. */
export function parseCommentBody(body: string) {
  const trimmed = body.trim();
  if (trimmed.length < MIN_COMMENT_LENGTH) {
    throw new Error("Comment cannot be empty");
  }
  if (trimmed.length > MAX_COMMENT_LENGTH) {
    throw new Error(
      `Comment must be ${MAX_COMMENT_LENGTH} characters or fewer`
    );
  }
  return trimmed;
}

/**
 * Saves a Question, or a Reply when `parentId` is given, and notifies whoever
 * should hear about it. Throws an Error whose
 * message can be shown to the person posting. Callers must already have checked
 * that `userId` may post on this lesson.
 */
export function createComment(
  userId: number,
  lessonId: number,
  parentId: number | null,
  body: string
) {
  const trimmed = parseCommentBody(body);

  const course = getCourseForLesson(lessonId);
  if (!course) {
    throw new Error("Lesson not found");
  }

  if (parentId !== null) {
    const parent = getCommentById(parentId);
    if (!parent) {
      throw new Error("Parent comment not found");
    }
    if (parent.lessonId !== lessonId) {
      throw new Error("Parent comment belongs to a different lesson");
    }
    if (parent.parentId !== null) {
      throw new Error("Replies can only be one level deep");
    }
  }

  // better-sqlite3 has one connection and runs synchronously, so the plain `db`
  // calls in here are part of this transaction.
  const comment = db.transaction(
    () => {
      const saved = db
        .insert(comments)
        .values({ userId, lessonId, parentId, body: trimmed })
        .returning()
        .get();
      if (parentId === null) saveQuestionNotification(saved.id);
      else saveReplyNotifications(saved.id);
      return saved;
    },
    { behavior: "immediate" }
  );

  sendDueNotificationsInBackground();
  return comment;
}
