import { eq } from "drizzle-orm";
import { data } from "react-router";
import type { Route } from "./+types/api.knock-token";
import { db } from "~/db";
import { users } from "~/db/schema";
import { knockGateway } from "~/lib/knock-gateway.server";
import { getCurrentUserId } from "~/lib/session";

/**
 * What the bell needs to show the signed-in person's feed. Whose feed it is
 * comes only from the session. `feed` is null when Knock isn't set up.
 */
export async function loader({ request }: Route.LoaderArgs) {
  const currentUserId = await getCurrentUserId(request);
  const user =
    currentUserId === null
      ? undefined
      : db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.id, currentUserId))
          .get();
  if (!user) throw data("Unauthorized", { status: 401 });

  return data(
    { userId: user.id, feed: await knockGateway.getFeedAccess(user.id) },
    { headers: { "Cache-Control": "no-store" } }
  );
}
