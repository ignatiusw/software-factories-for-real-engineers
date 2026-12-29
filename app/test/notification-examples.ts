import { NotificationType, RefundStatus } from "~/db/schema";
import type { NotificationEvent } from "~/lib/notification-events";

/** What someone might type to break out of a template. */
export const HOSTILE_TEXT =
  "A & <b>B</b> <img src=x onerror=alert(1)> **C** [x](https://evil.test) www.evil.test";

const comment = {
  commentId: 31,
  threadId: 31,
  courseId: 4,
  authorName: HOSTILE_TEXT,
  lessonTitle: HOSTILE_TEXT,
  courseTitle: HOSTILE_TEXT,
  quote: HOSTILE_TEXT,
  commentPath: "/courses/node/lessons/12?comment=31#comment-31",
};

/**
 * Events of each type, for checking the workflow files against. Include one
 * for each way the wording can go. Text that people type should be
 * HOSTILE_TEXT.
 */
export const NOTIFICATION_EXAMPLES: {
  [Type in NotificationType]: Extract<NotificationEvent, { type: Type }>[];
} = {
  [NotificationType.RefundDecision]: [
    {
      type: NotificationType.RefundDecision,
      data: {
        refundRequestId: 7,
        studentName: HOSTILE_TEXT,
        courseTitle: HOSTILE_TEXT,
        decision: RefundStatus.Approved,
        amountRefunded: "$49.00",
        declineReason: null,
        accessNote: "Your access to the course has now ended.",
      },
    },
    {
      type: NotificationType.RefundDecision,
      data: {
        refundRequestId: 7,
        studentName: HOSTILE_TEXT,
        courseTitle: HOSTILE_TEXT,
        decision: RefundStatus.Declined,
        amountRefunded: null,
        declineReason: HOSTILE_TEXT,
        accessNote: "Your access to the course has not changed.",
      },
    },
  ],
  [NotificationType.NewQuestion]: [
    { type: NotificationType.NewQuestion, data: comment },
  ],
};
