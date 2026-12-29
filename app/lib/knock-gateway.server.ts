import { NotificationType, RefundStatus } from "~/db/schema";
import type { NotificationEvent } from "~/lib/notification-events";

// ─── Knock gateway ───
// The only server code that talks to Knock. Tests swap `knockGateway` for the
// stand-in in ~/test/knock-gateway.

export type OutgoingNotification = NotificationEvent & {
  /** The same on every try, so Knock can ignore repeats. */
  idempotencyKey: string;
  recipient: { id: number; email: string };
};

export interface KnockGateway {
  /**
   * Resolves once the notification is accepted, and rejects if it isn't. Must
   * do one or the other in reasonable time: until it does, the notification
   * isn't tried again.
   */
  send(notification: OutgoingNotification): Promise<void>;
}

function renderEmail(event: NotificationEvent) {
  switch (event.type) {
    case NotificationType.RefundDecision: {
      const { data } = event;
      return {
        subject: `Refund request ${data.decision} — ${data.courseTitle}`,
        body: [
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
        ].join("\n"),
      };
    }
  }
}

/** Used when there are no Knock keys. Logging a notification accepts it. */
const logGateway: KnockGateway = {
  async send(notification) {
    const { subject, body } = renderEmail(notification);
    console.log(
      `[notification] type=${notification.type} to=${notification.recipient.email} subject=${subject}\n${body}`
    );
  },
};

export const knockGateway: KnockGateway = logGateway;
