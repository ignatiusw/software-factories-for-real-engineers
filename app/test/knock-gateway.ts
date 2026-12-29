import type {
  KnockGateway,
  OutgoingNotification,
} from "~/lib/knock-gateway.server";

/**
 * Stands in for Knock. Records every send, and can be told to refuse them or
 * never answer. Tests swap it in by mocking "~/lib/knock-gateway.server".
 */
export function createTestKnockGateway() {
  const sent: OutgoingNotification[] = [];

  const gateway = {
    /** Every send tried, whether or not it was accepted. */
    sent,
    behavior: "accept" as "accept" | "fail" | "hang",
    async send(notification: OutgoingNotification) {
      sent.push(notification);
      if (gateway.behavior === "fail") throw new Error("Knock is down");
      if (gateway.behavior === "hang") await new Promise<never>(() => {});
    },
    async getFeedAccess() {
      return null;
    },
  } satisfies KnockGateway & Record<string, unknown>;

  return gateway;
}
