export const TIME_LIMIT_MS = 10_000;

/**
 * Runs one call over the network, and fails if the whole of it takes over 10
 * seconds. Pass the signal on to the call. Reading the answer counts too, which
 * a client's own timeout may leave out.
 */
export async function withTimeLimit<Result>(
  call: (signal: AbortSignal) => Promise<Result>
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIME_LIMIT_MS);
  try {
    return await call(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}
