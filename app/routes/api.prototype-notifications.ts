// PROTOTYPE: send the current person one sample event, to watch it arrive.
import { data } from "react-router";
import type { Route } from "./+types/api.prototype-notifications";
import { getCurrentUserId } from "~/lib/session";
import type { EventData } from "~/prototype-notifications/events";
import { triggerKnock } from "~/prototype-notifications/knock-send.server";

const LESSON = "/courses/introduction-to-typescript/lessons/3";
const SAMPLES: Record<number, Omit<EventData, "at">> = {
  1: { kind: "refund-requested", actor: "Olivia Martinez", subject: "Design Systems with Tailwind", url: "/admin/refunds" },
  2: { kind: "question", actor: "Liam Thompson", subject: "Your First TypeScript Program", url: `${LESSON}#comment-1` },
  10: { kind: "seat-claimed", actor: "Priya Nair", subject: "Introduction to TypeScript", url: "/team" },
};
const REPLY: Omit<EventData, "at"> = {
  kind: "reply", actor: "Sarah Chen", subject: "Your First TypeScript Program", url: `${LESSON}#comment-2`,
};

export async function action({ request }: Route.ActionArgs) {
  const userId = await getCurrentUserId(request);
  if (!userId) throw data("No user", { status: 401 });
  await triggerKnock([userId], { ...(SAMPLES[userId] ?? REPLY), at: new Date().toISOString() });
  return { ok: true };
}
