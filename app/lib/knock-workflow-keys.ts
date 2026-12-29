import { NotificationType } from "~/db/schema";

/** The name of a folder in knock/workflows. */
export type WorkflowKey =
  | "refund-decision"
  | "refund-request"
  | "refund-receipt"
  | "seat-claimed"
  | "new-question"
  | "new-reply";

/** The workflow that sends each type. */
export const WORKFLOWS: Record<NotificationType, WorkflowKey> = {
  [NotificationType.RefundDecision]: "refund-decision",
  [NotificationType.RefundRequest]: "refund-request",
  [NotificationType.RefundReceipt]: "refund-receipt",
  [NotificationType.SeatClaimed]: "seat-claimed",
  [NotificationType.NewQuestion]: "new-question",
  [NotificationType.NewReply]: "new-reply",
};
