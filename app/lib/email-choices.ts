import { z } from "zod";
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

/** A form's `on` field, which says whether to turn an email on or off. */
export const emailOnSchema = z
  .enum(["true", "false"])
  .transform((on) => on === "true");

/**
 * The emails this person can turn off, in the order Settings shows them.
 * Question emails go to a course's instructor whatever that person's role is
 * now, so teaching a course counts too.
 */
export function emailTypesFor({
  role,
  teachesCourse,
}: {
  role: UserRole;
  teachesCourse: boolean;
}): OptionalEmailType[] {
  const getsQuestions = teachesCourse || role === UserRole.Instructor;
  return [
    NotificationType.NewReply,
    ...(getsQuestions ? [NotificationType.NewQuestion as const] : []),
    ...(role === UserRole.Admin
      ? [NotificationType.RefundRequest as const]
      : []),
  ];
}
