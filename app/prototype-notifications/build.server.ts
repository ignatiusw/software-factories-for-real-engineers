// PROTOTYPE, variant A: everything the server needs when we build it ourselves.
import { and, count, desc, eq, isNull } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { db, getSqlite } from "~/db";
import type { FeedData } from "./own-bell";
import type { ReplyEvent } from "./thread.server";

const notifications = sqliteTable("prototype_notifications", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull(),
  text: text("text").notNull(),
  url: text("url").notNull(),
  createdAt: text("created_at").notNull(),
  readAt: text("read_at"),
});

// Real version: a table in schema.ts and a generated migration.
function ensureTable() {
  getSqlite().exec(`CREATE TABLE IF NOT EXISTS prototype_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, text TEXT NOT NULL,
    url TEXT NOT NULL, created_at TEXT NOT NULL, read_at TEXT);
    CREATE INDEX IF NOT EXISTS prototype_notifications_user ON prototype_notifications (user_id, id);`);
}

export function insertOwnNotifications(event: ReplyEvent) {
  ensureTable();
  db.insert(notifications)
    .values(
      event.recipientIds.map((userId) => ({
        userId,
        text: `${event.replierName} replied in ${event.lessonTitle}`,
        url: event.url,
        createdAt: new Date().toISOString(),
      }))
    )
    .run();
}

export function readOwnFeed(userId: number): FeedData {
  ensureTable();
  const mine = eq(notifications.userId, userId);
  const items = db
    .select()
    .from(notifications)
    .where(mine)
    .orderBy(desc(notifications.id))
    .limit(20)
    .all();
  const unread = db
    .select({ n: count() })
    .from(notifications)
    .where(and(mine, isNull(notifications.readAt)))
    .get();
  return {
    unread: unread?.n ?? 0,
    items: items.map((n) => ({ ...n, id: String(n.id), read: n.readAt !== null })),
  };
}

export function markOwnRead(userId: number, id: string | null) {
  db.update(notifications)
    .set({ readAt: new Date().toISOString() })
    .where(
      and(
        eq(notifications.userId, userId),
        isNull(notifications.readAt),
        id ? eq(notifications.id, Number(id)) : undefined
      )
    )
    .run();
}

// Extending to email. No retries: a failure here is a lost email.
export async function sendOwnEmails(event: ReplyEvent) {
  for (const _recipient of event.recipientIds) {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: "Cadence prototype <onboarding@resend.dev>",
        to: "delivered@resend.dev", // Resend's test address, never a real person
        subject: `${event.replierName} replied in ${event.lessonTitle}`,
        text: `${event.replierName} replied in ${event.lessonTitle}.\n\nOpen: ${event.url}`,
      }),
    });
    if (!response.ok) throw new Error(`Resend ${response.status}`);
  }
}
