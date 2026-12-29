import { z } from "zod";

// For links that point at one thing on a page by carrying its ID as a search
// parameter. See comment-link.ts and refund-links.ts.

const idSchema = z.coerce.number().int().positive();

/** The ID in a search parameter, or null if it is missing or invalid. */
export function getIdParam(
  searchParams: URLSearchParams,
  name: string
): number | null {
  const parsed = idSchema.safeParse(searchParams.getAll(name).at(-1));
  return parsed.success ? parsed.data : null;
}

/** The same search parameters with one taken out. */
export function withoutParam(
  searchParams: URLSearchParams,
  name: string
): URLSearchParams {
  const rest = new URLSearchParams(searchParams);
  rest.delete(name);
  return rest;
}
