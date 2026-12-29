import {
  and,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  type SQL,
} from "drizzle-orm";
import { db } from "~/db";
import {
  comments,
  NotificationType,
  pendingNotifications,
  refunds,
  RefundStatus,
} from "~/db/schema";
import {
  knockGateway,
  type OutgoingNotification,
} from "~/lib/knock-gateway.server";
import { notificationEventSchema } from "~/lib/notification-events";
import { STUCK_AFTER_MINUTES } from "~/lib/notification-limits";

// ─── Sending notifications ───
// Sends the rows that save-notifications.server.ts saved, and retries them.

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

// Knock remembers an idempotency key for 24 hours. A retry after that could
// deliver the same notification twice.
const GIVE_UP_AFTER_HOURS = 24;
const GIVE_UP_AFTER_MS = GIVE_UP_AFTER_HOURS * HOUR_MS;
const KEEP_FAILED_FOR_MS = 7 * 24 * HOUR_MS;

/** How long to wait before the next try. The older it is, the longer. */
function retryDelayMs(ageMs: number) {
  if (ageMs < 10 * MINUTE_MS) return MINUTE_MS;
  if (ageMs < HOUR_MS) return 5 * MINUTE_MS;
  return 30 * MINUTE_MS;
}

declare global {
  var notificationKeysBeingSent: Set<string> | undefined;
}

// The idempotency keys of the sends still waiting for an answer. However long
// one takes, its row isn't sent again alongside it. Kept on globalThis because
// a code reload in development gives this module a second copy.
const keysBeingSent = (globalThis.notificationKeysBeingSent ??= new Set());

/**
 * Sends every notification that is due. A row is deleted once it is accepted.
 * One that isn't is logged and tried again later, for up to 24 hours. One that
 * is already older than that when first tried, because the server was down, gets
 * that one try.
 */
export async function sendDueNotifications() {
  const now = new Date();
  deleteOutdatedNotifications();
  giveUpOnOldNotifications(now);
  deleteOldFailures(now);

  // Together, so that one slow send doesn't hold up the others.
  await Promise.all(claimDueNotifications(now).map(sendNotification));

  // Again, for any whose last try just failed.
  giveUpOnOldNotifications(new Date());
}

function timeBefore(now: Date, ms: number) {
  return new Date(now.getTime() - ms).toISOString();
}

/**
 * Deletes what is still waiting to be sent or retried but no longer worth
 * telling anyone: a comment that has been deleted, or a refund request that has
 * been decided. The student's receipt and decision are about the same request,
 * and still go.
 */
function deleteOutdatedNotifications() {
  const decidedRequests = db
    .select({ id: refunds.id })
    .from(refunds)
    .where(ne(refunds.status, RefundStatus.Requested));

  const deletedComments = db
    .select({ id: comments.id })
    .from(comments)
    .where(isNotNull(comments.deletedAt));

  db.delete(pendingNotifications)
    .where(
      and(
        isNull(pendingNotifications.failedAt),
        notInArray(pendingNotifications.idempotencyKey, [...keysBeingSent]),
        or(
          inArray(pendingNotifications.commentId, deletedComments),
          and(
            eq(pendingNotifications.type, NotificationType.RefundRequest),
            inArray(pendingNotifications.refundId, decidedRequests)
          )
        )
      )
    )
    .run();
}

function giveUpOnOldNotifications(now: Date) {
  const givenUp = db
    .update(pendingNotifications)
    .set({ failedAt: now.toISOString() })
    .where(
      and(
        isNull(pendingNotifications.failedAt),
        isNotNull(pendingNotifications.lastTriedAt),
        // One still being sent may yet be accepted.
        notInArray(pendingNotifications.idempotencyKey, [...keysBeingSent]),
        lte(pendingNotifications.createdAt, timeBefore(now, GIVE_UP_AFTER_MS))
      )
    )
    .returning()
    .all();

  for (const row of givenUp) {
    console.error(
      `[notification] Gave up on ${row.type} notification ${row.id} after ${GIVE_UP_AFTER_HOURS} hours.`
    );
  }
}

function deleteOldFailures(now: Date) {
  db.delete(pendingNotifications)
    .where(
      lte(pendingNotifications.failedAt, timeBefore(now, KEEP_FAILED_FOR_MS))
    )
    .run();
}

/**
 * Finds what is due and not already being sent, and books the next try in case
 * this one fails.
 */
function claimDueNotifications(now: Date) {
  const due = db
    .select()
    .from(pendingNotifications)
    .where(
      and(
        isNull(pendingNotifications.failedAt),
        lte(pendingNotifications.nextDueAt, now.toISOString())
      )
    )
    .all()
    .filter((row) => !keysBeingSent.has(row.idempotencyKey));

  for (const row of due) {
    const ageMs = now.getTime() - new Date(row.createdAt).getTime();
    db.update(pendingNotifications)
      .set({
        lastTriedAt: now.toISOString(),
        nextDueAt: new Date(now.getTime() + retryDelayMs(ageMs)).toISOString(),
      })
      .where(eq(pendingNotifications.id, row.id))
      .run();
  }

  return due;
}

/** Makes what Knock is sent, and saves it so that every retry sends the same. */
function preparePayload(rowId: number, notification: OutgoingNotification) {
  const payload = knockGateway.prepare(notification);
  try {
    db.update(pendingNotifications)
      .set({ payload })
      .where(eq(pendingNotifications.id, rowId))
      .run();
  } catch {
    // The error itself holds the payload, which must never be logged.
    throw new Error("Could not save what Knock would be sent.");
  }
  return payload;
}

async function sendNotification(row: typeof pendingNotifications.$inferSelect) {
  keysBeingSent.add(row.idempotencyKey);
  try {
    const event = notificationEventSchema.parse(row);
    const notification = {
      ...event,
      idempotencyKey: row.idempotencyKey,
      recipient: { id: row.recipientId, email: row.recipientEmail },
    };
    await knockGateway.send(
      notification,
      row.payload ?? preparePayload(row.id, notification)
    );

    db.delete(pendingNotifications)
      .where(eq(pendingNotifications.id, row.id))
      .run();
  } catch (error) {
    console.error(
      `[notification] Could not send ${row.type} notification ${row.id}:`,
      error
    );
  } finally {
    keysBeingSent.delete(row.idempotencyKey);
  }
}

/**
 * Starts sending what is due, without making the caller wait. Never throws: the
 * event it follows is already saved.
 */
export function sendDueNotificationsInBackground() {
  sendDueNotifications().catch((error: unknown) => {
    console.error("[notification] Could not send due notifications:", error);
  });
}

// ─── Failures ───

const STUCK_AFTER_MS = STUCK_AFTER_MINUTES * MINUTE_MS;

/**
 * Counts the notifications an admin should know about: those still being tried
 * after STUCK_AFTER_MINUTES, and those we gave up on in the last 7 days.
 */
export function countStuckNotifications() {
  const waitingTooLong = and(
    isNull(pendingNotifications.failedAt),
    lt(pendingNotifications.createdAt, timeBefore(new Date(), STUCK_AFTER_MS))
  );
  const count = (where: SQL | undefined) =>
    db
      .select({ id: pendingNotifications.id })
      .from(pendingNotifications)
      .where(where)
      .all().length;

  return {
    waiting: count(waitingTooLong),
    failed: count(isNotNull(pendingNotifications.failedAt)),
  };
}
