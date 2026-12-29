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

const seatClaimedSchema = z.object({
  type: z.literal(NotificationType.SeatClaimed),
  data: z.object({
    teamPurchaseId: z.number().int(),
    claimantName: z.string(),
    courseTitle: z.string(),
  }),
});

export const notificationEventSchema = z.discriminatedUnion("type", [
  refundDecisionSchema,
  seatClaimedSchema,
]);

export type NotificationEvent = z.infer<typeof notificationEventSchema>;

export type NotificationEventData<Type extends NotificationType> = Extract<
  NotificationEvent,
  { type: Type }
>["data"];
