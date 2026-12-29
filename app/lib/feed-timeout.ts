import { isRequestInFlight, NetworkStatus, type Feed } from "@knocklabs/client";
import { TIME_LIMIT_MS } from "~/lib/time-limit";

/**
 * Marks a load of the feed as failed if it takes over 10 seconds, as Knock never
 * gives up on one itself. That also lets it be tried again, because Knock skips
 * a load while another is going. Returns a function that stops this.
 */
export function failSlowLoads(store: Feed["store"]) {
  let timer: ReturnType<typeof setTimeout> | undefined;

  function check() {
    if (!isRequestInFlight(store.getState().networkStatus)) {
      clearTimeout(timer);
      timer = undefined;
      return;
    }
    timer ??= setTimeout(
      () => store.getState().setNetworkStatus(NetworkStatus.error),
      TIME_LIMIT_MS
    );
  }

  check();
  const unsubscribe = store.subscribe(check);
  return () => {
    unsubscribe();
    clearTimeout(timer);
  };
}
