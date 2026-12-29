import { NotificationType } from "~/db/schema";
import {
  refundDecisionLog,
  refundDecisionMessage,
} from "~/lib/knock-workflows/refund-decision.server";
import {
  refundReceiptLog,
  refundReceiptMessage,
} from "~/lib/knock-workflows/refund-receipt.server";
import {
  refundRequestLog,
  refundRequestMessage,
} from "~/lib/knock-workflows/refund-request.server";
import {
  seatClaimedLog,
  seatClaimedMessage,
} from "~/lib/knock-workflows/seat-claimed.server";
import type { NotificationEvent } from "~/lib/notification-events";

// ─── Knock workflows ───
// Turns each type of Notification into what its workflow in knock/workflows
// expects. Each type has a file of its own in ./knock-workflows, and a case in
// each function here.

export type KnockContext = {
  /** Adds this database's prefix. Every ID sent to Knock needs it. */
  idFor: (id: number) => string;
  /** Adds Cadence's public web address to a path. */
  urlFor: (path: string) => string;
};

export type KnockMessage = {
  /** The name of its folder in knock/workflows. */
  workflow: string;
  /**
   * What the templates use, and all of it can be read in the recipient's
   * browser. Flat, because Knock drops anything nested from a grouped email.
   * Text that people type also needs an `_html` copy, made by toSafeHtml, for
   * HTML and bell rows.
   */
  data: Record<string, string | number | boolean>;
};

export function toKnockMessage(
  event: NotificationEvent,
  context: KnockContext
): KnockMessage {
  switch (event.type) {
    case NotificationType.RefundDecision:
      return refundDecisionMessage(event.data, context);
    case NotificationType.RefundRequest:
      return refundRequestMessage(event.data, context);
    case NotificationType.RefundReceipt:
      return refundReceiptMessage(event.data, context);
    case NotificationType.SeatClaimed:
      return seatClaimedMessage(event.data, context);
  }
}

/** What the server log shows instead when there are no Knock keys. */
export function toLogText(event: NotificationEvent): string {
  switch (event.type) {
    case NotificationType.RefundDecision:
      return refundDecisionLog(event.data);
    case NotificationType.RefundRequest:
      return refundRequestLog(event.data);
    case NotificationType.RefundReceipt:
      return refundReceiptLog(event.data);
    case NotificationType.SeatClaimed:
      return seatClaimedLog(event.data);
  }
}
