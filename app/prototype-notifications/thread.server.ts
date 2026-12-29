// PROTOTYPE: who hears about a real Reply, and where it opens.
import { and, eq, isNull, ne, or } from "drizzle-orm";
import { db } from "~/db";
import { comments, courses, lessons, modules, users } from "~/db/schema";
import { triggerKnock } from "./knock-send.server";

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

  await triggerKnock(
    people.map((p) => p.id),
    {
      kind: "reply",
      actor: replier.name,
      subject: place.title,
      url: `/courses/${place.slug}/lessons/${reply.lessonId}#comment-${reply.id}`,
      at: new Date().toISOString(),
    }
  ).catch((error) => console.error("[prototype] Knock trigger failed", error));
}
