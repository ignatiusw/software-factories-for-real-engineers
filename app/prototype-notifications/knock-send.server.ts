// PROTOTYPE: sending to Knock. Its own user ids, so the build-or-buy prototype's feeds stay as they were.
import Knock from "@knocklabs/node";
import type { EventData } from "./events";

let client: Knock | undefined;
const knock = () => (client ??= new Knock({ apiKey: process.env.KNOCK_API_KEY }));
export const knockUserId = (userId: number) => `proto-bell-${userId}`;

export async function triggerKnock(recipientIds: number[], event: EventData) {
  await knock().workflows.trigger("new-reply", {
    recipients: recipientIds.map((id) => ({ id: knockUserId(id) })),
    data: { ...event, replier_name: event.actor, lesson_title: event.subject },
  });
}
