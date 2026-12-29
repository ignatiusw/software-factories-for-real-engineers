import { and, eq, exists, isNull, ne, or } from "drizzle-orm";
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
import type {
  CommentNotificationData,
  NotificationEvent,
} from "~/lib/notification-events";
import { findRefundDecision } from "~/lib/refund-decisions.server";
import {
  describeMaxRefund,
  describeRefundConsequence,
} from "~/lib/refund-copy";
import type { RefundTerms } from "~/lib/refunds.server";
import { formatPrice } from "~/lib/utils";

// ─── Saving notifications ───
// Each event has one function that works out who to tell and saves a row for
// each of them. Call it inside the event's own transaction, so that both are
// saved or neither is. Once the transaction is over, call
// sendDueNotificationsInBackground.
//
// Uses positional parameters (project convention).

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
