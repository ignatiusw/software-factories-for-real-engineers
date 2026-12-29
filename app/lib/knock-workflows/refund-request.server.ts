import { NotificationType } from "~/db/schema";
import { WORKFLOWS } from "~/lib/knock-workflow-keys";
import { refundData } from "~/lib/knock-workflows/refund-data.server";
import type { KnockContext, KnockMessage } from "~/lib/knock-workflows.server";
import type { NotificationEventData } from "~/lib/notification-events";
import { refundRequestPath } from "~/lib/refund-links";

export function refundRequestMessage(
  data: NotificationEventData<NotificationType.RefundRequest>,
  context: KnockContext
): KnockMessage {
  return {
    workflow: WORKFLOWS[NotificationType.RefundRequest],
    data: {
      ...refundData(data, context),
      max_refund: data.maxRefund,
      request_url: context.urlFor(refundRequestPath(data.refundRequestId)),
      turn_off_url: context.turnOffUrlFor(NotificationType.RefundRequest),
    },
  };
}

/** The email as text, for the server log when there are no Knock keys. */
export function refundRequestLog(
  data: NotificationEventData<NotificationType.RefundRequest>
) {
  return [
    `subject=New refund request from ${data.studentName} for ${data.courseTitle}`,
    `${data.studentName} has asked for a refund for ${data.courseTitle}. The most that can be refunded is ${data.maxRefund}.`,
  ].join("\n");
}
