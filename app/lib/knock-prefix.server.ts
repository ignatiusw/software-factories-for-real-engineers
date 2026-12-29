import { db } from "~/db";
import { knockPrefix } from "~/db/schema";

/**
 * What goes in front of every ID sent to Knock. Read each time, because seeding
 * the database while the app runs changes it.
 */
export function readKnockPrefix({ isProduction }: { isProduction: boolean }) {
  const prefix = db.select().from(knockPrefix).get()?.prefix;

  if (isProduction) {
    // Its people are made up, and production would send them real email.
    if (prefix) {
      throw new Error(
        "This database was made by the seed script, so it can't be used in production. To run a production build on it, set NODE_ENV=development. See docs/knock.md."
      );
    }
    return "";
  }

  if (!prefix) {
    throw new Error(
      "This database has no prefix for Knock, so its people could be mixed up with another developer's. Run `npm run db:seed`, which replaces the data in it."
    );
  }
  return prefix;
}
