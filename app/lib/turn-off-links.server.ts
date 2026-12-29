import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { data } from "react-router";
import { z } from "zod";
import { db } from "~/db";
import { users } from "~/db/schema";
import {
  OPTIONAL_EMAIL_TYPES,
  type OptionalEmailType,
} from "~/lib/email-choices";
import {
  readNotificationSettings,
  type NotificationSettings,
} from "~/lib/notification-settings.server";

// ─── Turn-off links ───
// The link in an email that turns off that type for the person it was sent to,
// without signing in. Whoever has a link can use it, and it never expires, so
// one must only ever be sent to the person it names.

/**
 * Signs the links in the server log when there are no Knock keys, so that they
 * can be tried. Not a secret: without keys nothing is saved, and production
 * can't start without the real one.
 */
const NO_KEYS_SECRET = "no-knock-keys";

const targetSchema = z.object({
  type: z.enum(OPTIONAL_EMAIL_TYPES),
  userId: z.coerce.number().int().positive().safe(),
});

/** Whose emails a link turns off, and which. */
export type TurnOffTarget = { userId: number; type: OptionalEmailType };

export function createTurnOffLinks(settings: NotificationSettings | null) {
  const secret = settings?.turnOffLinkSecret ?? NO_KEYS_SECRET;

  // Half of the hash, to keep links short. 128 bits is still far too many to
  // guess. Hex, because mail apps can leave a "-" or "_" off the end of a link.
  const sign = (target: string) =>
    createHmac("sha256", secret)
      .update(`turn-off-emails:${target}`)
      .digest("hex")
      .slice(0, 32);

  return {
    pathFor(userId: number, type: OptionalEmailType) {
      const target = `${type}.${userId}`;
      return `/turn-off-emails/${target}.${sign(target)}`;
    },

    /** Null unless we made this token, the last part of a link's path. */
    read(token: string): TurnOffTarget | null {
      const [, target, signature] = /^(.+)\.([0-9a-f]{32})$/.exec(token) ?? [];
      if (!target || !signature) return null;
      if (!timingSafeEqual(Buffer.from(signature), Buffer.from(sign(target))))
        return null;

      const [type, userId] = target.split(".");
      const parsed = targetSchema.safeParse({ type, userId });
      return parsed.success ? parsed.data : null;
    },
  };
}

export const turnOffLinks = createTurnOffLinks(
  readNotificationSettings(process.env)
);

/**
 * Who a link is for, and which email it turns off. Throws a 404 if we didn't
 * make it, or if the person's account was removed: saving a choice would add
 * them to Knock again.
 */
export function findTurnOffTarget(token: string): TurnOffTarget {
  const target = turnOffLinks.read(token);
  const user =
    target &&
    db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, target.userId))
      .get();
  if (!user) throw data("This link doesn't work.", { status: 404 });
  return target;
}
