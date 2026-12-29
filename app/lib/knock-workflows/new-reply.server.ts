import { NotificationType } from "~/db/schema";
import { commentMessage } from "~/lib/knock-workflows/comment-data.server";
import type { KnockContext, KnockMessage } from "~/lib/knock-workflows.server";
import type { CommentNotificationData } from "~/lib/notification-events";

export function newReplyMessage(
  data: CommentNotificationData,
  context: KnockContext
): KnockMessage {
  return {
    ...commentMessage(NotificationType.NewReply, data, context),
    workflow: "new-reply",
  };
}

/** The email as text, for the server log when there are no Knock keys. */
export function newReplyLog(data: CommentNotificationData) {
  return [
    `subject=${data.authorName} replied in a thread on ${data.lessonTitle}`,
    `${data.authorName} replied in a thread on ${data.lessonTitle}, in ${data.courseTitle}: "${data.quote}"`,
    `View reply: ${data.commentPath}`,
  ].join("\n");
}
