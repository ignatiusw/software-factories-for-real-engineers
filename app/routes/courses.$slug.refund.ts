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
} from "~/lib/refunds.server";
import { saveRefundRequestNotifications } from "~/lib/save-notifications.server";
import { sendDueNotificationsInBackground } from "~/lib/send-notifications.server";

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
  // insert. A thrown response undoes the transaction, as any other error does.
  db.transaction(
    () => {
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

      const { id: refundId } = db
        .insert(refunds)
        .values({
          purchaseId: purchase.id,
          status: RefundStatus.Requested,
          reason: parsed.data.reason,
        })
        .returning({ id: refunds.id })
        .get();

      saveRefundRequestNotifications(refundId, getRefundTerms(purchase));
    },
    { behavior: "immediate" }
  );

  sendDueNotificationsInBackground();

  return redirect("/settings");
}
