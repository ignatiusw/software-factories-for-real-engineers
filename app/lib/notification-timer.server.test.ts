import { afterEach, beforeEach, expect, it, vi } from "vitest";

const sendDue = vi.fn();

vi.mock("~/lib/send-notifications.server", () => ({
  sendDueNotificationsInBackground: sendDue,
}));

/** Starts the timer from a newly loaded copy of the code. */
async function loadAndStart() {
  vi.resetModules();
  const { startNotificationTimer } =
    await import("./notification-timer.server");
  startNotificationTimer();
}

beforeEach(() => {
  vi.useFakeTimers();
  sendDue.mockClear();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

it("sends what is due at startup, then at least once a minute", async () => {
  await loadAndStart();
  expect(sendDue).toHaveBeenCalledTimes(1);

  for (let minute = 1; minute <= 5; minute++) {
    sendDue.mockClear();
    vi.advanceTimersByTime(60_000);
    expect(sendDue).toHaveBeenCalled();
  }
});

it("leaves one timer running after the code reloads", async () => {
  await loadAndStart();
  await loadAndStart();
  await loadAndStart();

  expect(vi.getTimerCount()).toBe(1);
});
