import { z } from "zod";

const linkSchema = z.object({
  request: z.coerce.number().int().positive(),
});

/**
 * The path that opens the Refund Requests page at one request. Add Cadence's
 * public web address in front for links outside the app, such as in emails.
 */
export function refundRequestPath(refundId: number): string {
  return `/admin/refunds?request=${refundId}`;
}

/** The request a link points at, or null if there is none or it is invalid. */
export function parseLinkedRefundId(
  searchParams: URLSearchParams
): number | null {
  const parsed = linkSchema.safeParse(Object.fromEntries(searchParams));
  return parsed.success ? parsed.data.request : null;
}

/** The same search parameters with the link's own one taken out. */
export function withoutLinkedRefundId(
  searchParams: URLSearchParams
): URLSearchParams {
  const rest = new URLSearchParams(searchParams);
  rest.delete("request");
  return rest;
}
