import { oneLine, toSafeHtml } from "~/lib/knock-text";
import type { OptionalEmailType } from "~/lib/email-choices";
import { WORKFLOWS } from "~/lib/knock-workflow-keys";
import type { KnockContext, KnockMessage } from "~/lib/knock-workflows.server";
import type { CommentNotificationData } from "~/lib/notification-events";

/**
 * What every workflow about a comment is sent. The cancellation key is the same
 * for everyone notified about the comment, so that one call can take it out of
 * all their waiting emails.
 */
export function commentMessage(
  type: OptionalEmailType,
  data: CommentNotificationData,
  { idFor, urlFor, turnOffUrlFor }: KnockContext
): KnockMessage {
  const authorName = oneLine(data.authorName);
  const lessonTitle = oneLine(data.lessonTitle);
  const courseTitle = oneLine(data.courseTitle);

  return {
    workflow: WORKFLOWS[type],
    cancellationKey: idFor(data.commentId),
    data: {
      comment_id: idFor(data.commentId),
      thread_id: idFor(data.threadId),
      course_id: idFor(data.courseId),
      author_name: authorName,
      author_name_html: toSafeHtml(authorName),
      lesson_title: lessonTitle,
      lesson_title_html: toSafeHtml(lessonTitle),
      course_title: courseTitle,
      course_title_html: toSafeHtml(courseTitle),
      quote: data.quote,
      quote_html: toSafeHtml(data.quote),
      comment_url: urlFor(data.commentPath),
      settings_url: urlFor("/settings"),
      turn_off_url: turnOffUrlFor(type),
    },
  };
}
