import { eq } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { db } from "~/db";
import { courses, purchases, refunds, RefundStatus, users } from "~/db/schema";

// Kept apart from refunds.server.ts, which imports the notifications module,
// because notifications need this too.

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
      studentId: users.id,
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
