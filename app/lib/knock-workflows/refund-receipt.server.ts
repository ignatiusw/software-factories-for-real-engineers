import { NotificationType } from "~/db/schema";
import { WORKFLOWS } from "~/lib/knock-workflow-keys";
import { refundData } from "~/lib/knock-workflows/refund-data.server";
import type { KnockContext, KnockMessage } from "~/lib/knock-workflows.server";
import type { NotificationEventData } from "~/lib/notification-events";

export function refundReceiptMessage(
  data: NotificationEventData<NotificationType.RefundReceipt>,
  context: KnockContext
): KnockMessage {
  return {
    workflow: WORKFLOWS[NotificationType.RefundReceipt],
    data: {
      ...refundData(data, context),
      amount_paid: data.amountPaid,
      // Empty when they don't apply. The templates check for that.
      max_refund_note: data.maxRefundNote ?? "",
      consequence: data.consequence ?? "",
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
