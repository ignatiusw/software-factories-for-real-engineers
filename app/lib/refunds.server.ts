import {
  and,
  asc,
  countDistinct,
  desc,
  eq,
  inArray,
  isNull,
  notExists,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { db } from "~/db";
import {
  coupons,
  courses,
  enrollments,
  lessonProgress,
  lessons,
  modules,
  purchases,
  refunds,
  users,
  videoWatchEvents,
  LessonProgressStatus,
  RefundStatus,
} from "~/db/schema";
import { formatPrice } from "~/lib/utils";

// ─── Refunds ───
// The rules for making and deciding a refund request. See GLOSSARY.md for the
// language, and docs/adr/0001 for why a refund deletes the enrollment but
// leaves the student's progress alone.
//
// Uses positional parameters (project convention).

export const REFUND_WINDOW_DAYS = 14;
const WATCH_LIMIT_SECONDS = 2 * 60 * 60;
const COMPLETION_LIMIT = 0.5;

type Purchase = typeof purchases.$inferSelect;

function approvedRefundOfPurchase() {
  return db
    .select({ one: sql`1` })
    .from(refunds)
    .where(
      and(
        eq(refunds.purchaseId, purchases.id),
        eq(refunds.status, RefundStatus.Approved)
      )
    );
}

function seatsOfPurchase() {
  return db
    .select({ one: sql`1` })
    .from(coupons)
    .where(eq(coupons.purchaseId, purchases.id));
}

// ─── Finding purchases ───

/** One purchase, only if it is this student's and for this course. */
export function findPurchase(
  userId: number,
  courseId: number,
  purchaseId: number
) {
  return db
    .select()
    .from(purchases)
    .where(
      and(
        eq(purchases.id, purchaseId),
        eq(purchases.userId, userId),
        eq(purchases.courseId, courseId)
      )
    )
    .get();
}

/**
 * The purchase behind a student's own access: their latest that is neither a
 * team purchase nor refunded.
 */
export function findIndividualPurchase(userId: number, courseId: number) {
  return db
    .select()
    .from(purchases)
    .where(
      and(
        eq(purchases.userId, userId),
        eq(purchases.courseId, courseId),
        notExists(seatsOfPurchase()),
        notExists(approvedRefundOfPurchase())
      )
    )
    .orderBy(desc(purchases.createdAt), desc(purchases.id))
    .get();
}

// ─── Progress ───

export type RefundProgress = {
  completedLessons: number;
  totalLessons: number;
  secondsWatched: number;
};

/** The two figures the refund limits are measured against. */
export function getRefundProgress(
  userId: number,
  courseId: number
): RefundProgress {
  const lessonIds = db
    .select({ id: lessons.id })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(modules.courseId, courseId))
    .all()
    .map((row) => row.id);

  if (lessonIds.length === 0) {
    return { completedLessons: 0, totalLessons: 0, secondsWatched: 0 };
  }

  const completed = db
    .select({ count: countDistinct(lessonProgress.lessonId) })
    .from(lessonProgress)
    .where(
      and(
        eq(lessonProgress.userId, userId),
        eq(lessonProgress.status, LessonProgressStatus.Completed),
        inArray(lessonProgress.lessonId, lessonIds)
      )
    )
    .get();

  const furthestPerLesson = db
    .select({
      furthest: sql<number>`max(${videoWatchEvents.positionSeconds})`,
    })
    .from(videoWatchEvents)
    .where(
      and(
        eq(videoWatchEvents.userId, userId),
        inArray(videoWatchEvents.lessonId, lessonIds)
      )
    )
    .groupBy(videoWatchEvents.lessonId)
    .all();

  return {
    completedLessons: completed?.count ?? 0,
    totalLessons: lessonIds.length,
    secondsWatched: furthestPerLesson.reduce(
      (total, row) => total + row.furthest,
      0
    ),
  };
}

// ─── Is a purchase refundable? ───

// The fourteen-day window is counted in whole days, not hours — someone who
// buys at 23:00 should still get the whole of their fourteenth day.
function calendarDay(when: Date): string {
  const month = String(when.getMonth() + 1).padStart(2, "0");
  const day = String(when.getDate()).padStart(2, "0");
  return `${when.getFullYear()}-${month}-${day}`;
}

function lastDayOfWindow(purchasedAtIso: string): string {
  const deadline = new Date(purchasedAtIso);
  deadline.setDate(deadline.getDate() + REFUND_WINDOW_DAYS);
  return calendarDay(deadline);
}

type RefundBlock = { status: 403 | 409; message: string };

/** Why a purchase is not refundable right now, or null if it is. */
export function getRefundBlock(purchase: Purchase): RefundBlock | null {
  const existing = db
    .select({ status: refunds.status })
    .from(refunds)
    .where(
      and(
        eq(refunds.purchaseId, purchase.id),
        inArray(refunds.status, [RefundStatus.Requested, RefundStatus.Approved])
      )
    )
    .all();

  if (existing.some((row) => row.status === RefundStatus.Approved)) {
    return {
      status: 409,
      message: "This purchase has already been refunded.",
    };
  }

  if (existing.length > 0) {
    return {
      status: 409,
      message: "You already have a refund request pending for this purchase.",
    };
  }

  // A claimed seat belongs to whoever claimed it, so only unclaimed ones can be
  // handed back.
  const { isTeamPurchase, unclaimedSeats } = getRefundTerms(purchase);

  if (isTeamPurchase && unclaimedSeats === 0) {
    return {
      status: 403,
      message: "Every seat in this team purchase has been claimed.",
    };
  }

  if (calendarDay(new Date()) > lastDayOfWindow(purchase.createdAt)) {
    return {
      status: 403,
      message: `The ${REFUND_WINDOW_DAYS}-day window has closed.`,
    };
  }

  const progress = getRefundProgress(purchase.userId, purchase.courseId);

  if (
    progress.totalLessons > 0 &&
    progress.completedLessons / progress.totalLessons >= COMPLETION_LIMIT
  ) {
    return {
      status: 403,
      message:
        "You have completed too much of this course to request a refund.",
    };
  }

  if (progress.secondsWatched >= WATCH_LIMIT_SECONDS) {
    return {
      status: 403,
      message: "You have watched too much of this course to request a refund.",
    };
  }

  return null;
}

// ─── What a refund would do ───

export type RefundTerms = {
  isTeamPurchase: boolean;
  totalSeats: number;
  unclaimedSeats: number;
  /** In cents. For a team purchase, only its unclaimed seats count. */
  maxAmount: number;
  endsEnrollment: boolean;
};

export function getRefundTerms(purchase: Purchase): RefundTerms {
  const seats = db
    .select({ redeemedByUserId: coupons.redeemedByUserId })
    .from(coupons)
    .where(eq(coupons.purchaseId, purchase.id))
    .all();

  if (seats.length > 0) {
    const unclaimedSeats = seats.filter(
      (seat) => seat.redeemedByUserId === null
    ).length;

    return {
      isTeamPurchase: true,
      totalSeats: seats.length,
      unclaimedSeats,
      maxAmount: Math.floor(
        (purchase.amountPaid * unclaimedSeats) / seats.length
      ),
      endsEnrollment: false,
    };
  }

  // Someone who also holds a claimed seat has access that this purchase did
  // not pay for, and claimed seats keep theirs.
  const holdsClaimedSeat = db
    .select({ id: coupons.id })
    .from(coupons)
    .where(
      and(
        eq(coupons.redeemedByUserId, purchase.userId),
        eq(coupons.courseId, purchase.courseId)
      )
    )
    .get();

  return {
    isTeamPurchase: false,
    totalSeats: 0,
    unclaimedSeats: 0,
    maxAmount: purchase.amountPaid,
    endsEnrollment: !holdsClaimedSeat,
  };
}

/** Every purchase a student may request a refund for now, latest first. */
export function listRefundablePurchases(userId: number, courseId: number) {
  return db
    .select()
    .from(purchases)
    .where(and(eq(purchases.userId, userId), eq(purchases.courseId, courseId)))
    .orderBy(desc(purchases.createdAt), desc(purchases.id))
    .all()
    .filter((purchase) => !getRefundBlock(purchase))
    .map((purchase) => {
      return {
        id: purchase.id,
        purchasedAt: purchase.createdAt,
        amountPaid: purchase.amountPaid,
        ...getRefundTerms(purchase),
      };
    });
}

export type RefundablePurchase = ReturnType<
  typeof listRefundablePurchases
>[number];

// ─── Admin decisions ───

/** Every pending request, oldest first, with what an admin needs to decide. */
export function listPendingRefundRequests() {
  return db
    .select({
      id: refunds.id,
      reason: refunds.reason,
      requestedAt: refunds.requestedAt,
      purchase: purchases,
      studentName: users.name,
      studentEmail: users.email,
      courseTitle: courses.title,
      courseSlug: courses.slug,
    })
    .from(refunds)
    .innerJoin(purchases, eq(refunds.purchaseId, purchases.id))
    .innerJoin(users, eq(purchases.userId, users.id))
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(eq(refunds.status, RefundStatus.Requested))
    .orderBy(asc(refunds.requestedAt), asc(refunds.id))
    .all()
    .map((row) => ({
      ...row,
      progress: getRefundProgress(row.purchase.userId, row.purchase.courseId),
      terms: getRefundTerms(row.purchase),
    }));
}

/** Who decided a request and how, or null if it is pending or unknown. */
export function findRefundDecision(refundId: number) {
  const admins = alias(users, "admins");
  const row = db
    .select({
      status: refunds.status,
      amountRefunded: refunds.amountRefunded,
      declineReason: refunds.declineReason,
      decidedAt: refunds.resolvedAt,
      adminId: admins.id,
      adminName: admins.name,
      studentName: users.name,
      courseTitle: courses.title,
    })
    .from(refunds)
    .innerJoin(purchases, eq(refunds.purchaseId, purchases.id))
    .innerJoin(users, eq(purchases.userId, users.id))
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .innerJoin(admins, eq(refunds.resolvedByUserId, admins.id))
    .where(eq(refunds.id, refundId))
    .get();

  if (!row || row.status === RefundStatus.Requested || !row.decidedAt) {
    return null;
  }

  return { ...row, status: row.status, decidedAt: row.decidedAt };
}

export type DecisionResult =
  | { ok: true }
  | { ok: false; status: 400 | 403 | 404 | 409; error: string };

type DecidableRequest =
  | { ok: true; purchase: Purchase }
  | Extract<DecisionResult, { ok: false }>;

function findDecidableRequest(
  refundId: number,
  adminId: number
): DecidableRequest {
  const row = db
    .select({ status: refunds.status, purchase: purchases })
    .from(refunds)
    .innerJoin(purchases, eq(refunds.purchaseId, purchases.id))
    .where(eq(refunds.id, refundId))
    .get();

  if (!row) {
    return { ok: false, status: 404, error: "Refund request not found." };
  }

  if (row.status !== RefundStatus.Requested) {
    return {
      ok: false,
      status: 409,
      error: `This refund request has already been ${row.status}.`,
    };
  }

  if (row.purchase.userId === adminId) {
    return {
      ok: false,
      status: 403,
      error: "Another admin has to decide your own refund request.",
    };
  }

  return { ok: true, purchase: row.purchase };
}

/**
 * Approves a pending request for `amount` cents and ends the access it paid
 * for. Callers must already have checked that `adminId` is an admin.
 */
export function approveRefundRequest(
  refundId: number,
  adminId: number,
  amount: number
): DecisionResult {
  // better-sqlite3 has one connection and runs synchronously, so the plain `db`
  // calls in here are part of this transaction. "immediate" takes the write
  // lock before reading, so no seat can be claimed between check and write.
  return db.transaction(
    (): DecisionResult => {
      const request = findDecidableRequest(refundId, adminId);
      if (!request.ok) return request;

      const { purchase } = request;
      const terms = getRefundTerms(purchase);

      if (terms.maxAmount <= 0) {
        return {
          ok: false,
          status: 409,
          error: terms.isTeamPurchase
            ? "Every seat has been claimed, so there is nothing left to refund."
            : "Nothing was paid for this purchase, so there is nothing to refund.",
        };
      }

      if (!Number.isInteger(amount) || amount <= 0) {
        return {
          ok: false,
          status: 400,
          error: "Enter an amount above $0.",
        };
      }

      if (amount > terms.maxAmount) {
        return {
          ok: false,
          status: 409,
          error: `The most you can refund is ${formatPrice(terms.maxAmount)}.`,
        };
      }

      const now = new Date().toISOString();

      db.update(refunds)
        .set({
          status: RefundStatus.Approved,
          amountRefunded: amount,
          resolvedAt: now,
          resolvedByUserId: adminId,
        })
        .where(eq(refunds.id, refundId))
        .run();

      if (terms.isTeamPurchase) {
        db.update(coupons)
          .set({ refundedAt: now })
          .where(
            and(
              eq(coupons.purchaseId, purchase.id),
              isNull(coupons.redeemedByUserId)
            )
          )
          .run();
      }

      if (terms.endsEnrollment) {
        db.delete(enrollments)
          .where(
            and(
              eq(enrollments.userId, purchase.userId),
              eq(enrollments.courseId, purchase.courseId)
            )
          )
          .run();
      }

      return { ok: true };
    },
    { behavior: "immediate" }
  );
}

/** Declines a pending request. Access and coupons are left as they are. */
export function declineRefundRequest(
  refundId: number,
  adminId: number,
  declineReason: string
): DecisionResult {
  return db.transaction(
    (): DecisionResult => {
      const request = findDecidableRequest(refundId, adminId);
      if (!request.ok) return request;

      db.update(refunds)
        .set({
          status: RefundStatus.Declined,
          declineReason,
          resolvedAt: new Date().toISOString(),
          resolvedByUserId: adminId,
        })
        .where(eq(refunds.id, refundId))
        .run();

      return { ok: true };
    },
    { behavior: "immediate" }
  );
}

/**
 * The email promised when the request was made. There is no mail transport
 * wired up yet, so callers log it.
 */
export function buildRefundDecisionEmail(refundId: number) {
  const row = db
    .select({
      status: refunds.status,
      amountRefunded: refunds.amountRefunded,
      declineReason: refunds.declineReason,
      purchase: purchases,
      studentName: users.name,
      studentEmail: users.email,
      courseTitle: courses.title,
    })
    .from(refunds)
    .innerJoin(purchases, eq(refunds.purchaseId, purchases.id))
    .innerJoin(users, eq(purchases.userId, users.id))
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(eq(refunds.id, refundId))
    .get();

  if (!row || row.status === RefundStatus.Requested) return null;

  const approved = row.status === RefundStatus.Approved;
  const terms = getRefundTerms(row.purchase);

  let accessNote = "Your access to the course has not changed.";
  if (approved && terms.isTeamPurchase) {
    accessNote =
      "The coupons for its unclaimed seats no longer work. Anyone who already claimed a seat keeps their access.";
  } else if (terms.isTeamPurchase) {
    // The buyer may have no access of their own to talk about.
    accessNote = "The seats you bought and their coupons have not changed.";
  } else if (approved && terms.endsEnrollment) {
    accessNote = "Your access to the course has now ended.";
  }

  return {
    to: row.studentEmail,
    subject: `Refund request ${row.status} — ${row.courseTitle}`,
    body: [
      `Hi ${row.studentName},`,
      "",
      approved
        ? `We have approved your refund request for "${row.courseTitle}". Your refund is ${formatPrice(row.amountRefunded)}.`
        : `We have declined your refund request for "${row.courseTitle}".`,
      ...(row.declineReason ? ["", `Reason: ${row.declineReason}`] : []),
      "",
      accessNote,
      "",
      "— The Cadence team",
    ].join("\n"),
  };
}
