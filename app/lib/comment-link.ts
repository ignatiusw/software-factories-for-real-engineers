import { getIdParam, withoutParam } from "~/lib/link-params";

// A link to a comment carries the comment's ID twice. Browsers never send the
// "#" part to the server, so the search parameter is what lets the lesson page
// choose a notice; the anchor is what scrolls to the comment.

/** Path from the site root. Emails need the public address in front. */
export function commentPath({
  courseSlug,
  lessonId,
  commentId,
}: {
  courseSlug: string;
  lessonId: number;
  commentId: number;
}) {
  return `/courses/${courseSlug}/lessons/${lessonId}?comment=${commentId}#${commentAnchorId(commentId)}`;
}

/** The `id` of the element a comment link scrolls to. */
export function commentAnchorId(commentId: number) {
  return `comment-${commentId}`;
}

/** The comment a visitor followed a link to. Null without a valid ID. */
export function getLinkedCommentId(searchParams: URLSearchParams) {
  return getIdParam(searchParams, "comment");
}

/** The same search parameters with the link's own one taken out. */
export function withoutLinkedCommentId(searchParams: URLSearchParams) {
  return withoutParam(searchParams, "comment");
}
