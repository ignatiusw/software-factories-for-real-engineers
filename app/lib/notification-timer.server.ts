import { sendDueNotificationsInBackground } from "~/lib/send-notifications.server";

// More often than the shortest wait between tries, so that a retry due every
// minute isn't missed by a moment and left until the check after.
const CHECK_EVERY_MS = 15_000;

declare global {
  var notificationTimer: NodeJS.Timeout | undefined;
}

/**
 * Sends what is due now, which picks up anything left from before a restart,
 * then keeps checking. Replaces the timer from an earlier call, so a code
 * reload in development leaves one, running the new code.
 */
export function startNotificationTimer() {
  clearInterval(globalThis.notificationTimer);
  sendDueNotificationsInBackground();
  globalThis.notificationTimer = setInterval(
    sendDueNotificationsInBackground,
    CHECK_EVERY_MS
  );
  // The timer alone shouldn't stop the process from exiting.
  globalThis.notificationTimer.unref();
}
