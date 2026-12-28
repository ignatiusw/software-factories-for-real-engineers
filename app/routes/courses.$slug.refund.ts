import { data, redirect } from "react-router";
import { z } from "zod";
import type { Route } from "./+types/courses.$slug.refund";
import { getCurrentUserId } from "~/lib/session";
import { db } from "~/db";
import { courses, refunds, users, RefundStatus } from "~/db/schema";
import { eq } from "drizzle-orm";
import { parseFormData, parseParams } from "~/lib/validation";
import {
  findPurchase,
  getRefundBlock,
  getRefundTerms,
  type RefundTerms,
} from "~/lib/refunds.server";
import { describeMaxRefund } from "~/lib/refund-copy";
import { formatPrice } from "~/lib/utils";

const refundParamsSchema = z.object({
  slug: z.string().min(1),
});

const refundActionSchema = z.object({
  purchaseId: z.coerce.number().int(),
  reason: z
    .string()
    .trim()
    .min(10, "Tell us a little more about why you want a refund.")
    .max(1000, "Please keep your reason under 1000 characters."),
});

function getCourseBySlug(slug: string) {
  return db.select().from(courses).where(eq(courses.slug, slug)).get();
}

/**
 * The confirmation the student gets in their inbox. There is no mail
 * transport wired up yet, so the built message goes to the server log.
 */
function buildRefundRequestEmail(input: {
  studentName: string;
  studentEmail: string;
  courseTitle: string;
  amountPaid: number;
  terms: RefundTerms;
}) {
  let consequence = "";
  if (input.terms.isTeamPurchase) {
    consequence =
      " Any refund, even a partial one, stops the coupons for its unclaimed seats from working.";
  } else if (input.terms.endsEnrollment) {
    consequence =
      " Any refund, even a partial one, ends the access this purchase paid for.";
  }

  return {
    to: input.studentEmail,
    subject: `Refund request received — ${input.courseTitle}`,
    body: [
      `Hi ${input.studentName},`,
      "",
      `We have your refund request for "${input.courseTitle}".`,
      `You paid ${formatPrice(input.amountPaid)}. ${describeMaxRefund(input.terms)}`.trim(),
      "",
      `An admin will review your request and decide whether to refund you, and how much.${consequence} You do not need to do anything else — we will email you with the decision and the amount of any refund.`,
      "",
      "— The Cadence team",
    ].join("\n"),
  };
}

export async function action({ params, request }: Route.ActionArgs) {
  const currentUserId = await getCurrentUserId(request);

  if (!currentUserId) {
    throw data("You must be logged in to request a refund.", { status: 401 });
  }

  const { slug } = parseParams(params, refundParamsSchema);
  const course = getCourseBySlug(slug);

  if (!course) {
    throw data("Course not found", { status: 404 });
  }

  const student = db
    .select()
    .from(users)
    .where(eq(users.id, currentUserId))
    .get();

  if (!student) {
    throw data("User not found", { status: 404 });
  }

  const formData = await request.formData();
  const parsed = parseFormData(formData, refundActionSchema);

  if (!parsed.success) {
    // The page fills this in, so the student has no field to correct.
    if (parsed.errors.purchaseId) {
      throw data("Choose which purchase to request a refund for.", {
        status: 400,
      });
    }

    return data({ errors: parsed.errors }, { status: 400 });
  }

  // Checked after the last await, so nothing can change between this and the
  // insert.
  const purchase = findPurchase(
    currentUserId,
    course.id,
    parsed.data.purchaseId
  );

  if (!purchase) {
    throw data("Purchase not found.", { status: 404 });
  }

  const block = getRefundBlock(purchase);

  if (block) {
    throw data(block.message, { status: block.status });
  }

  db
    .insert(refunds)
    .values({
      purchaseId: purchase.id,
      status: RefundStatus.Requested,
      reason: parsed.data.reason,
    })
    .returning()
    .get();

  const email = buildRefundRequestEmail({
    studentName: student.name,
    studentEmail: student.email,
    courseTitle: course.title,
    amountPaid: purchase.amountPaid,
    terms: getRefundTerms(purchase),
  });

  console.log(
    `[email] to=${email.to} subject=${email.subject}\n${email.body}`
  );

  return redirect("/settings");
}
