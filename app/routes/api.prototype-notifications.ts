// PROTOTYPE: mark one or all Notifications as read (variants A and C).
import { data } from "react-router";
import { z } from "zod";
import type { Route } from "./+types/api.prototype-notifications";
import { getCurrentUserId } from "~/lib/session";
import { parseFormData } from "~/lib/validation";
import { markOwnRead } from "~/prototype-notifications/build.server";
import { markKnockRead } from "~/prototype-notifications/knock-read.server";

const schema = z.object({ id: z.string(), variant: z.enum(["A", "C"]) });

export async function action({ request }: Route.ActionArgs) {
  const userId = await getCurrentUserId(request);
  const parsed = parseFormData(await request.formData(), schema);
  if (!userId || !parsed.success) throw data("Bad request", { status: 400 });
  const id = parsed.data.id || null;
  if (parsed.data.variant === "A") markOwnRead(userId, id);
  else await markKnockRead(userId, id);
  return { ok: true };
}
