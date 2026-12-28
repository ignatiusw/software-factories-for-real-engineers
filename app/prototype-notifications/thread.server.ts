// PROTOTYPE. The part both versions need: who hears about a Reply, and where it opens.
import { and, eq, isNull, ne, or } from "drizzle-orm";
import { db } from "~/db";
import { comments, courses, lessons, modules, users } from "~/db/schema";
import { insertOwnNotifications, sendOwnEmails } from "./build.server";
import { triggerKnock } from "./knock-send.server";

export type ReplyEvent = {
  replyId: number;
  replierName: string;
  lessonTitle: string;
  url: string;
  recipientIds: number[];
};

export type SendTiming = { at: string; summary: string };
let lastSend: SendTiming | null = null;
export const getLastSend = () => lastSend;

async function timed(label: string, run: () => unknown) {
  const start = performance.now();
  let failed = "";
  try {
    await run();
  } catch (error) {
    failed = ` FAILED: ${error instanceof Error ? error.message : error}`;
    console.error(`[prototype] ${label}`, error);
  }
  return `${label} ${(performance.now() - start).toFixed(1)}ms${failed}`;
}

export async function notifyReply(reply: {
  id: number;
  parentId: number | null;
  userId: number;
  lessonId: number;
}) {
  if (reply.parentId === null) return;

  const people = db
    .selectDistinct({ id: comments.userId })
    .from(comments)
    .where(
      and(
        or(eq(comments.id, reply.parentId), eq(comments.parentId, reply.parentId)),
        isNull(comments.deletedAt),
        ne(comments.userId, reply.userId)
      )
    )
    .all();
  const place = db
    .select({ title: lessons.title, slug: courses.slug })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .innerJoin(courses, eq(modules.courseId, courses.id))
    .where(eq(lessons.id, reply.lessonId))
    .get();
  const replier = db.select().from(users).where(eq(users.id, reply.userId)).get();
  if (!place || !replier || people.length === 0) return;

  const event: ReplyEvent = {
    replyId: reply.id,
    replierName: replier.name,
    lessonTitle: place.title,
    url: `/courses/${place.slug}/lessons/${reply.lessonId}#comment-${reply.id}`,
    recipientIds: people.map((p) => p.id),
  };

  const results = [
    await timed("own table", () => insertOwnNotifications(event)),
    await timed("Resend email", () => sendOwnEmails(event)),
    await timed("Knock trigger", () => triggerKnock(event)),
  ];
  lastSend = {
    at: new Date().toISOString(),
    summary: `to ${event.recipientIds.length}: ${results.join(" · ")}`,
  };
  console.log("[prototype] sent", lastSend.summary);
}
