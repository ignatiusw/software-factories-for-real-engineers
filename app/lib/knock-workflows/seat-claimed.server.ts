import { NotificationType } from "~/db/schema";
import { oneLine, toSafeHtml } from "~/lib/knock-text";
import { WORKFLOWS } from "~/lib/knock-workflow-keys";
import type { KnockContext, KnockMessage } from "~/lib/knock-workflows.server";
import type { NotificationEventData } from "~/lib/notification-events";

export function seatClaimedMessage(
  data: NotificationEventData<NotificationType.SeatClaimed>,
  { idFor, urlFor }: KnockContext
): KnockMessage {
  return {
    workflow: WORKFLOWS[NotificationType.SeatClaimed],
    data: {
      // Claims with the same one share a row.
      team_purchase_id: idFor(data.teamPurchaseId),
      claimant_name_html: toSafeHtml(oneLine(data.claimantName)),
      course_title_html: toSafeHtml(oneLine(data.courseTitle)),
      team_url: urlFor("/team"),
    },
  };
}

/** The bell row as text, for the server log when there are no Knock keys. */
export function seatClaimedLog(
  data: NotificationEventData<NotificationType.SeatClaimed>
) {
  return `${data.claimantName} claimed a Seat in ${data.courseTitle}`;
}
