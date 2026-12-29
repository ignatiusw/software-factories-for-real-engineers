import type { NotificationType } from "~/db/schema";
import { oneLine, toSafeHtml } from "~/lib/knock-text";
import type { KnockContext, KnockMessage } from "~/lib/knock-workflows.server";
import type { NotificationEventData } from "~/lib/notification-events";

export function refundReceiptMessage(
  data: NotificationEventData<NotificationType.RefundReceipt>,
  { idFor, urlFor }: KnockContext
): KnockMessage {
  const studentName = oneLine(data.studentName);
  const courseTitle = oneLine(data.courseTitle);

  return {
    workflow: "refund-receipt",
    data: {
      refund_request_id: idFor(data.refundRequestId),
      student_name: studentName,
      student_name_html: toSafeHtml(studentName),
      course_title: courseTitle,
      course_title_html: toSafeHtml(courseTitle),
      amount_paid: data.amountPaid,
      // Empty when they don't apply. The templates check for that.
      max_refund_note: data.maxRefundNote ?? "",
      consequence: data.consequence ?? "",
      settings_url: urlFor("/settings"),
    },
  };
}

/** The email as text, for the server log when there are no Knock keys. */
export function refundReceiptLog(
  data: NotificationEventData<NotificationType.RefundReceipt>
) {
  const maxRefundNote = data.maxRefundNote ? ` ${data.maxRefundNote}` : "";
  const consequence = data.consequence ? ` ${data.consequence}` : "";

  return [
    `subject=We received your refund request for ${data.courseTitle}`,
    `Hi ${data.studentName},`,
    "",
    `We have your refund request for "${data.courseTitle}".`,
    `You paid ${data.amountPaid}.${maxRefundNote}`,
    "",
    `An admin will review your request and decide whether to refund you, and how much.${consequence} You do not need to do anything else — we will email you with the decision and the amount of any refund.`,
    "",
    "— The Cadence team",
  ].join("\n");
}
