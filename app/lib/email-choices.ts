import { NotificationType, UserRole } from "~/db/schema";

// ─── Email choices ───
// Which emails people can turn off. Knock holds the only copy of what each
// person chose: read and change it through the gateway. Safe in the browser.

export const OPTIONAL_EMAIL_TYPES = [
  NotificationType.NewReply,
  NotificationType.NewQuestion,
  NotificationType.RefundRequest,
] as const;

export type OptionalEmailType = (typeof OPTIONAL_EMAIL_TYPES)[number];

/** Whether each email is on. One that was never chosen is on. */
export type EmailChoices = Record<OptionalEmailType, boolean>;

/** The emails this person can turn off, in the order Settings shows them. */
export function emailTypesFor(role: UserRole): OptionalEmailType[] {
  switch (role) {
    case UserRole.Student:
      return [NotificationType.NewReply];
    case UserRole.Instructor:
      return [NotificationType.NewReply, NotificationType.NewQuestion];
    case UserRole.Admin:
      return [NotificationType.NewReply, NotificationType.RefundRequest];
  }
}
