import { NotificationType, RefundStatus } from "~/db/schema";
import { toSafeHtml } from "~/lib/knock-text";
import { WORKFLOWS } from "~/lib/knock-workflow-keys";
import { refundData } from "~/lib/knock-workflows/refund-data.server";
import type { KnockContext, KnockMessage } from "~/lib/knock-workflows.server";
import type { NotificationEventData } from "~/lib/notification-events";

export function refundDecisionMessage(
  data: NotificationEventData<NotificationType.RefundDecision>,
  context: KnockContext
): KnockMessage {
  return {
    workflow: WORKFLOWS[NotificationType.RefundDecision],
    data: {
      ...refundData(data, context),
      decision: data.decision,
      ...(data.amountRefunded && { amount_refunded: data.amountRefunded }),
      ...(data.declineReason && {
        decline_reason: data.declineReason,
        decline_reason_html: toSafeHtml(data.declineReason),
      }),
      access_note: data.accessNote,
    },
  };
}

/** The email as text, for the server log when there are no Knock keys. */
export function refundDecisionLog(
  data: NotificationEventData<NotificationType.RefundDecision>
) {
  return [
    `subject=Your refund request for ${data.courseTitle} was ${data.decision}`,
    `Hi ${data.studentName},`,
    "",
    data.decision === RefundStatus.Approved
      ? `We have approved your refund request for "${data.courseTitle}". Your refund is ${data.amountRefunded}.`
      : `We have declined your refund request for "${data.courseTitle}".`,
    ...(data.declineReason ? ["", `Reason: ${data.declineReason}`] : []),
    "",
    data.accessNote,
    "",
    "— The Cadence team",
  ].join("\n");
}
