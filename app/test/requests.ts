import { setCurrentUserId } from "~/lib/session";

/**
 * What every loader and action is given when this person opens `path`, or
 * submits `form` to it. Null means signed out. Add the route's own `params` and
 * `pattern`.
 */
export async function requestAs(
  userId: number | null,
  path: string,
  init: { form?: Record<string, string>; headers?: Record<string, string> } = {}
) {
  const url = new URL(path, "http://localhost");
  const headers = new Headers(init.headers);
  if (userId !== null) {
    const setCookie = await setCurrentUserId(new Request(url), userId);
    headers.set("Cookie", setCookie.split(";")[0]);
  }
  return {
    request: new Request(url, {
      headers,
      ...(init.form && {
        method: "POST",
        body: new URLSearchParams(init.form),
      }),
    }),
    url,
    context: {} as never,
  };
}
