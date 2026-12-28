// PROTOTYPE, variants B and C: sending. Email would be a step added to the workflow in
// Knock's dashboard, plus each person's address passed with the recipient here.
import Knock from "@knocklabs/node";
import type { ReplyEvent } from "./thread.server";

let client: Knock | undefined;
export const knock = () => (client ??= new Knock({ apiKey: process.env.KNOCK_API_KEY }));
export const knockUserId = (userId: number) => `proto-${userId}`;

export async function triggerKnock(event: ReplyEvent) {
  await knock().workflows.trigger("new-reply", {
    recipients: event.recipientIds.map((id) => ({ id: knockUserId(id) })),
    data: {
      replier_name: event.replierName,
      lesson_title: event.lessonTitle,
      url: event.url,
    },
  });
}
