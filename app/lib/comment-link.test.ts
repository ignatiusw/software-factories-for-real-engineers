import { expect, it } from "vitest";
import { commentPath } from "./comment-link";

it("links to a comment with its ID for the server and as an anchor", () => {
  expect(
    commentPath({ courseSlug: "test-course", lessonId: 7, commentId: 42 })
  ).toBe("/courses/test-course/lessons/7?comment=42#comment-42");
});
