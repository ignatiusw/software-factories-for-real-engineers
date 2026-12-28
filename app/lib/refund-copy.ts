import { formatPrice } from "~/lib/utils";

/**
 * The most a student can get back, for the request form and the email. Empty
 * for a free purchase. Not in refunds.server.ts because the browser needs it.
 */
export function describeMaxRefund(terms: {
  isTeamPurchase: boolean;
  unclaimedSeats: number;
  maxAmount: number;
}): string {
  if (terms.maxAmount <= 0) return "";

  const most = `The most that can be refunded is ${formatPrice(terms.maxAmount)}`;
  if (!terms.isTeamPurchase) return `${most}.`;

  const seats = terms.unclaimedSeats === 1 ? "seat" : "seats";
  return `${most}, for the ${terms.unclaimedSeats} ${seats} still unclaimed. This goes down if more seats are claimed before an admin decides.`;
}
