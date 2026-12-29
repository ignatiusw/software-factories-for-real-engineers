import { and, eq, isNull, lte } from "drizzle-orm";
import { db } from "~/db";
import {
  courses,
  NotificationType,
  pendingNotifications,
  purchases,
  refunds,
  RefundStatus,
  users,
} from "~/db/schema";
import { knockGateway } from "~/lib/knock-gateway.server";
import {
  notificationEventSchema,
  type NotificationEvent,
} from "~/lib/notification-events";
import { formatPrice } from "~/lib/utils";

// ─── Notifications ───
// Each event has one function that works out who to tell and saves a row for
// each of them. Call it inside the event's own transaction, so that both are
// saved or neither is. Once the transaction is over, call
// sendDueNotificationsInBackground.
//
// Uses positional parameters (project convention).

// ─── Events ───

function saveNotification(
  recipientId: number,
  event: NotificationEvent,
  subject: { commentId: number } | { refundId: number }
) {
  db.insert(pendingNotifications)
    .values({ recipientId, ...event, ...subject })
    .run();
}

/**
 * Tells the student who made a refund request that it was decided. Call after
 * the decision is written. `accessNote` says what happens to their access.
 */
export function saveRefundDecisionNotification(
  refundId: number,
  accessNote: string
) {
  const row = db
    .select({
      status: refunds.status,
      amountRefunded: refunds.amountRefunded,
      declineReason: refunds.declineReason,
      studentId: users.id,
      studentName: users.name,
      courseTitle: courses.title,
    })
    .from(refunds)
    .innerJoin(purchases, eq(refunds.purchaseId, purchases.id))
    .innerJoin(users, eq(purchases.userId, users.id))
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(eq(refunds.id, refundId))
    .get();

  if (!row || row.status === RefundStatus.Requested) {
    throw new Error(`Refund request ${refundId} has not been decided.`);
  }

  const approved = row.status === RefundStatus.Approved;

  saveNotification(
    row.studentId,
    {
      type: NotificationType.RefundDecision,
      data: {
        refundRequestId: refundId,
        studentName: row.studentName,
        courseTitle: row.courseTitle,
        decision: approved ? "approved" : "declined",
        amountRefunded: approved ? formatPrice(row.amountRefunded) : null,
        declineReason: row.declineReason,
        accessNote,
      },
    },
    { refundId }
  );
}

// ─── Sending ───

// Must stay longer than one send can take, or a row could be sent twice at once.
const RETRY_DELAY_MS = 60_000;

/**
 * Sends every notification that is due. A row is deleted once it is accepted.
 * One that isn't is logged and kept, and is due again after RETRY_DELAY_MS.
 */
export async function sendDueNotifications() {
  const now = new Date();
  const isDue = and(
    isNull(pendingNotifications.failedAt),
    lte(pendingNotifications.nextDueAt, now.toISOString())
  );

  // Moving the due time on before sending means a second call that starts while
  // these are still being sent leaves them alone.
  const claimed = db
    .update(pendingNotifications)
    .set({
      lastTriedAt: now.toISOString(),
      nextDueAt: new Date(now.getTime() + RETRY_DELAY_MS).toISOString(),
    })
    .where(isDue)
    .returning()
    .all();

  // Together, so that one slow send doesn't hold up the others.
  await Promise.all(claimed.map(sendNotification));
}

async function sendNotification(row: typeof pendingNotifications.$inferSelect) {
  try {
    const event = notificationEventSchema.parse(row);
    const recipient = db
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(eq(users.id, row.recipientId))
      .get();
    if (!recipient) throw new Error(`User ${row.recipientId} not found.`);

    await knockGateway.send({
      ...event,
      idempotencyKey: row.idempotencyKey,
      recipient,
    });

    db.delete(pendingNotifications)
      .where(eq(pendingNotifications.id, row.id))
      .run();
  } catch (error) {
    console.error(
      `[notification] Could not send ${row.type} notification ${row.id}:`,
      error
    );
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
