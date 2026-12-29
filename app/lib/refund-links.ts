import { getIdParam, withoutParam } from "~/lib/link-params";

/**
 * The path that opens the Refund Requests page at one request. Add Cadence's
 * public web address in front for links outside the app, such as in emails.
 */
export function refundRequestPath(refundId: number): string {
  return `/admin/refunds?request=${refundId}`;
}

/** The Refund Request a visitor followed a link to. Null without a valid ID. */
export function getLinkedRefundRequestId(searchParams: URLSearchParams) {
  return getIdParam(searchParams, "request");
}

/** The same search parameters with the link's own one taken out. */
export function withoutLinkedRefundRequestId(searchParams: URLSearchParams) {
  return withoutParam(searchParams, "request");
}
