import { NotificationType } from "~/db/schema";
import { commentMessage } from "~/lib/knock-workflows/comment-data.server";
import type { KnockContext, KnockMessage } from "~/lib/knock-workflows.server";
import type { CommentNotificationData } from "~/lib/notification-events";

export function newQuestionMessage(
  data: CommentNotificationData,
  context: KnockContext
): KnockMessage {
  const message = commentMessage(NotificationType.NewQuestion, data, context);
  return {
    ...message,
    workflow: "new-question",
    data: {
      ...message.data,
      questions_url: context.urlFor("/instructor/questions"),
    },
  };
}

/** The email as text, for the server log when there are no Knock keys. */
export function newQuestionLog(data: CommentNotificationData) {
  return [
    `subject=${data.authorName} asked a question on ${data.lessonTitle}`,
    `${data.authorName} asked a question on ${data.lessonTitle}, in ${data.courseTitle}: "${data.quote}"`,
    `View question: ${data.commentPath}`,
  ].join("\n");
}
