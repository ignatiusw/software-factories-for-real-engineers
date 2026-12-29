import { z } from "zod";
import { NotificationType, RefundStatus } from "~/db/schema";

// What each type of Notification carries: everything its wording needs, so it
// still reads correctly if it is sent hours after the event. Names are text.
// Never add who caused the event as an ID or an email address, because Knock
// shows that to the reader.

const refundDecisionSchema = z.object({
  type: z.literal(NotificationType.RefundDecision),
  data: z.object({
    refundRequestId: z.number().int(),
    studentName: z.string(),
    courseTitle: z.string(),
    decision: z.enum([RefundStatus.Approved, RefundStatus.Declined]),
    /** Formatted, like "$49.00". Null when declined. */
    amountRefunded: z.string().nullable(),
    /** The admin's words. Null when approved. */
    declineReason: z.string().nullable(),
    /** What happens to the student's access, as a sentence. */
    accessNote: z.string(),
  }),
});

/** What a Notification about a comment carries, whichever type it is. */
const commentDataSchema = z.object({
  commentId: z.number().int(),
  /** The Question's ID. For a new Question, the same as commentId. */
  threadId: z.number().int(),
  courseId: z.number().int(),
  authorName: z.string(),
  lessonTitle: z.string(),
  courseTitle: z.string(),
  /** Made by quoteComment. */
  quote: z.string(),
  /** Made by commentPath. */
  commentPath: z.string(),
});

export type CommentNotificationData = z.infer<typeof commentDataSchema>;

const newQuestionSchema = z.object({
  type: z.literal(NotificationType.NewQuestion),
  data: commentDataSchema,
});

export const notificationEventSchema = z.discriminatedUnion("type", [
  refundDecisionSchema,
  newQuestionSchema,
]);

export type NotificationEvent = z.infer<typeof notificationEventSchema>;

export type NotificationEventData<Type extends NotificationType> = Extract<
  NotificationEvent,
  { type: Type }
>["data"];
