import { oneLine, toSafeHtml } from "~/lib/knock-text";
import type { KnockContext } from "~/lib/knock-workflows.server";

/** What every workflow about a refund request is sent. */
export function refundData(
  data: { refundRequestId: number; studentName: string; courseTitle: string },
  { idFor, urlFor }: KnockContext
) {
  const studentName = oneLine(data.studentName);
  const courseTitle = oneLine(data.courseTitle);

  return {
    refund_request_id: idFor(data.refundRequestId),
    student_name: studentName,
    student_name_html: toSafeHtml(studentName),
    course_title: courseTitle,
    course_title_html: toSafeHtml(courseTitle),
    settings_url: urlFor("/settings"),
  };
}
