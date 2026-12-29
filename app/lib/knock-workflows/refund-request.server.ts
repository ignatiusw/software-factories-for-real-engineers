import { NotificationType } from "~/db/schema";
import { oneLine, toSafeHtml } from "~/lib/knock-text";
import type { KnockContext, KnockMessage } from "~/lib/knock-workflows.server";
import type { NotificationEventData } from "~/lib/notification-events";
import { refundRequestPath } from "~/lib/refund-links";

export function refundRequestMessage(
  data: NotificationEventData<NotificationType.RefundRequest>,
  { idFor, urlFor, turnOffUrlFor }: KnockContext
): KnockMessage {
  const studentName = oneLine(data.studentName);
  const courseTitle = oneLine(data.courseTitle);

  return {
    workflow: "refund-request",
    data: {
      refund_request_id: idFor(data.refundRequestId),
      student_name: studentName,
      student_name_html: toSafeHtml(studentName),
      course_title: courseTitle,
      course_title_html: toSafeHtml(courseTitle),
      max_refund: data.maxRefund,
      request_url: urlFor(refundRequestPath(data.refundRequestId)),
      settings_url: urlFor("/settings"),
      turn_off_url: turnOffUrlFor(NotificationType.RefundRequest),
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
