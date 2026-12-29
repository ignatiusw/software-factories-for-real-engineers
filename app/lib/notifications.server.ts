import {
  and,
  eq,
  exists,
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
  courses,
  enrollments,
  lessons,
  modules,
  NotificationType,
  pendingNotifications,
  purchases,
  refunds,
  RefundStatus,
  UserRole,
  users,
} from "~/db/schema";
import { commentPath } from "~/lib/comment-link";
import { quoteComment } from "~/lib/comment-quote.server";
import { knockGateway } from "~/lib/knock-gateway.server";
import {
  notificationEventSchema,
  type CommentNotificationData,
  type NotificationEvent,
} from "~/lib/notification-events";
import { STUCK_AFTER_MINUTES } from "~/lib/notification-limits";
import { findRefundDecision } from "~/lib/refund-decisions.server";
import { describeMaxRefund } from "~/lib/refund-copy";
import type { RefundTerms } from "~/lib/refunds.server";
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
  subject?: { commentId: number } | { refundId: number }
) {
  const recipient = db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, recipientId))
    .get();
  if (!recipient) throw new Error(`User ${recipientId} not found.`);

  db.insert(pendingNotifications)
    .values({
      recipientId,
      recipientEmail: recipient.email,
      ...event,
      ...subject,
    })
    .run();
}

/**
 * Tells every admin about a new refund request, except the student who made it,
 * who gets a receipt instead. Call after the request is written, with what a
 * refund would do.
 */
export function saveRefundRequestNotifications(
  refundId: number,
  terms: RefundTerms
) {
  const request = db
    .select({
      studentId: users.id,
      studentName: users.name,
      courseTitle: courses.title,
      amountPaid: purchases.amountPaid,
    })
    .from(refunds)
    .innerJoin(purchases, eq(refunds.purchaseId, purchases.id))
    .innerJoin(users, eq(purchases.userId, users.id))
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(eq(refunds.id, refundId))
    .get();
  if (!request) throw new Error(`Refund request ${refundId} not found.`);

  const { studentId, studentName, courseTitle, amountPaid } = request;

  const admins = db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, UserRole.Admin), ne(users.id, studentId)))
    .all();

  for (const admin of admins) {
    saveNotification(
      admin.id,
      {
        type: NotificationType.RefundRequest,
        data: {
          refundRequestId: refundId,
          studentName,
          courseTitle,
          // formatPrice calls nothing "Free".
          maxRefund:
            terms.maxAmount > 0 ? formatPrice(terms.maxAmount) : "$0.00",
        },
      },
      { refundId }
    );
  }

  saveNotification(
    studentId,
    {
      type: NotificationType.RefundReceipt,
      data: {
        refundRequestId: refundId,
        studentName,
        courseTitle,
        amountPaid: formatPrice(amountPaid),
        maxRefundNote: describeMaxRefund(terms) || null,
        consequence: describeRefundConsequence(terms),
      },
    },
    { refundId }
  );
}

/** What any refund would end, in words for the student. Null if nothing. */
function describeRefundConsequence(terms: RefundTerms) {
  if (terms.isTeamPurchase) {
    return "Any refund, even a partial one, stops the coupons for its unclaimed seats from working.";
  }
  return terms.endsEnrollment
    ? "Any refund, even a partial one, ends the access this purchase paid for."
    : null;
}

/**
 * Tells the student who made a refund request that it was decided. Call after
 * the decision is written. `accessNote` says what happens to their access.
 */
export function saveRefundDecisionNotification(
  refundId: number,
  accessNote: string
) {
  const decision = findRefundDecision(refundId);
  if (!decision) {
    throw new Error(`Refund request ${refundId} has not been decided.`);
  }

  const { status, amountRefunded } = decision;

  saveNotification(
    decision.studentId,
    {
      type: NotificationType.RefundDecision,
      data: {
        refundRequestId: refundId,
        studentName: decision.studentName,
        courseTitle: decision.courseTitle,
        decision: status,
        amountRefunded:
          status === RefundStatus.Approved ? formatPrice(amountRefunded) : null,
        declineReason: decision.declineReason,
        accessNote,
      },
    },
    { refundId }
  );
}

/**
 * Tells the buyer of a team purchase that someone claimed one of its seats,
 * unless they claimed it themselves.
 */
export function saveSeatClaimedNotification(
  purchaseId: number,
  claimantId: number
) {
  const purchase = db
    .select({ buyerId: purchases.userId, courseTitle: courses.title })
    .from(purchases)
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(eq(purchases.id, purchaseId))
    .get();
  if (!purchase) throw new Error(`Purchase ${purchaseId} not found.`);
  if (purchase.buyerId === claimantId) return;

  const claimant = db
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, claimantId))
    .get();
  if (!claimant) throw new Error(`User ${claimantId} not found.`);

  saveNotification(purchase.buyerId, {
    type: NotificationType.SeatClaimed,
    data: {
      teamPurchaseId: purchaseId,
      claimantName: claimant.name,
      courseTitle: purchase.courseTitle,
    },
  });
}

function findCommentForNotification(commentId: number) {
  const comment = db
    .select({
      body: comments.body,
      parentId: comments.parentId,
      authorId: users.id,
      authorName: users.name,
      lessonId: lessons.id,
      lessonTitle: lessons.title,
      courseId: courses.id,
      courseTitle: courses.title,
      courseSlug: courses.slug,
      instructorId: courses.instructorId,
    })
    .from(comments)
    .innerJoin(users, eq(comments.userId, users.id))
    .innerJoin(lessons, eq(comments.lessonId, lessons.id))
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .innerJoin(courses, eq(modules.courseId, courses.id))
    .where(eq(comments.id, commentId))
    .get();
  if (!comment) throw new Error(`Comment ${commentId} not found.`);

  const { authorId, instructorId, courseId } = comment;
  const data: CommentNotificationData = {
    commentId,
    threadId: comment.parentId ?? commentId,
    courseId,
    authorName: comment.authorName,
    lessonTitle: comment.lessonTitle,
    courseTitle: comment.courseTitle,
    quote: quoteComment(comment.body),
    commentPath: commentPath({
      courseSlug: comment.courseSlug,
      lessonId: comment.lessonId,
      commentId,
    }),
  };
  return { authorId, instructorId, data };
}

/** Tells the course's instructor about a new Question, unless they asked it. */
export function saveQuestionNotification(questionId: number) {
  const { authorId, instructorId, data } =
    findCommentForNotification(questionId);
  if (authorId === instructorId) return;

  saveNotification(
    instructorId,
    { type: NotificationType.NewQuestion, data },
    { commentId: questionId }
  );
}

/**
 * Tells everyone else in the Thread about a new Reply: whoever has a comment
 * there that isn't deleted, and can still open the course.
 */
export function saveReplyNotifications(replyId: number) {
  const { authorId, instructorId, data } = findCommentForNotification(replyId);

  // Country-based pricing can also block someone, but that depends on where
  // they are when they visit, so it can't be checked here.
  const enrollment = db
    .select({ id: enrollments.id })
    .from(enrollments)
    .where(
      and(
        eq(enrollments.userId, users.id),
        eq(enrollments.courseId, data.courseId)
      )
    );

  const recipients = db
    .selectDistinct({ id: users.id })
    .from(comments)
    .innerJoin(users, eq(comments.userId, users.id))
    .where(
      and(
        or(
          eq(comments.id, data.threadId),
          eq(comments.parentId, data.threadId)
        ),
        isNull(comments.deletedAt),
        ne(users.id, authorId),
        or(
          eq(users.id, instructorId),
          eq(users.role, UserRole.Admin),
          exists(enrollment)
        )
      )
    )
    .all();

  for (const recipient of recipients) {
    saveNotification(
      recipient.id,
      { type: NotificationType.NewReply, data },
      { commentId: replyId }
    );
  }
}

// ─── Sending ───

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

async function sendNotification(row: typeof pendingNotifications.$inferSelect) {
  keysBeingSent.add(row.idempotencyKey);
  try {
    const event = notificationEventSchema.parse(row);
    await knockGateway.send({
      ...event,
      idempotencyKey: row.idempotencyKey,
      recipient: { id: row.recipientId, email: row.recipientEmail },
    });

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

// ─── Changing what was sent ───
// Tried once, in the background. The event it follows stands either way.

/**
 * Marks a decided refund request as read in every admin's bell, without making
 * the caller wait. Never throws.
 */
export function markRefundRequestAsReadInBackground(refundId: number) {
  markRefundRequestAsRead(refundId).catch((error: unknown) => {
    console.error(
      `[notification] Could not mark refund request ${refundId} as read:`,
      error
    );
  });
}

async function markRefundRequestAsRead(refundId: number) {
  const rowIds = await knockGateway.findRows({
    workflow: "refund-request",
    idName: "refund_request_id",
    id: refundId,
  });
  if (rowIds.length > 0) await knockGateway.markRowsAsRead(rowIds);
}

const COMMENT_WORKFLOWS = ["new-question", "new-reply"];

/**
 * Takes a deleted comment out of everyone's bell and any email still waiting,
 * without making the caller wait. Never throws. Notifications about its Replies
 * stay.
 */
export function withdrawCommentInBackground(commentId: number) {
  withdrawComment(commentId).catch((error: unknown) => {
    console.error(
      `[notification] Could not fully withdraw comment ${commentId}:`,
      error
    );
  });
}

async function withdrawComment(commentId: number) {
  // Each on its own, so that one failing doesn't stop the others.
  const results = await Promise.allSettled(
    COMMENT_WORKFLOWS.flatMap((workflow) => [
      knockGateway.cancelEmails({ workflow, id: commentId }),
      archiveCommentRows(workflow, commentId),
    ])
  );
  const errors = results.flatMap((result) =>
    result.status === "rejected" ? [result.reason] : []
  );
  if (errors.length > 0) {
    throw new AggregateError(errors, `${errors.length} calls to Knock failed`);
  }
}

async function archiveCommentRows(workflow: string, commentId: number) {
  const rowIds = await knockGateway.findRows({
    workflow,
    idName: "comment_id",
    id: commentId,
  });
  if (rowIds.length > 0) await knockGateway.archiveRows(rowIds);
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
