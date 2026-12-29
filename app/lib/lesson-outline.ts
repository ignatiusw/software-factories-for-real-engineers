import { lessons } from "~/db/schema";

/**
 * The lesson columns anyone may see, for pages that list a course's lessons.
 *
 * Whatever a loader returns reaches the browser even if the page never shows
 * it, so those pages select these rather than whole rows, which carry the paid
 * content (text, video and code links).
 */
export const lessonOutlineColumns = {
  id: lessons.id,
  moduleId: lessons.moduleId,
  title: lessons.title,
  position: lessons.position,
  durationMinutes: lessons.durationMinutes,
};
