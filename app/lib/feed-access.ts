import type { FeedAccess } from "~/lib/knock-gateway.server";
import { withTimeLimit } from "~/lib/time-limit";

/** What /api/knock-token answers. */
type TokenAnswer = { userId: number; feed: FeedAccess | null };

/** Another tab signed out, or signed in as somebody else. */
export class SessionChangedError extends Error {}

/**
 * Asks Cadence for what the bell needs. Null if Knock isn't set up. Throws a
 * SessionChangedError if this person is no longer the one signed in.
 */
export async function fetchFeedAccess(userId: number) {
  return withTimeLimit(async (signal) => {
    const response = await fetch("/api/knock-token", { signal });
    const signedOut = response.status === 401;
    if (!signedOut && !response.ok) {
      throw new Error(`No token for the bell: ${response.status}`);
    }

    const answer: TokenAnswer | null = signedOut ? null : await response.json();
    if (answer?.userId !== userId) {
      throw new SessionChangedError("Someone else is signed in now.");
    }
    return answer.feed;
  });
}
