import { data, redirect } from "react-router";
import { z } from "zod";
import type { Route } from "./+types/turn-off-emails.$token";
import { knockGateway } from "~/lib/knock-gateway.server";
import { findTurnOffTarget } from "~/lib/turn-off-links.server";
import { parseFormData } from "~/lib/validation";

// The link in an email, which is also where the mail app's own unsubscribe
// button sends its POST. That comes from another website with no session, and
// the link's signature is what allows it.
//
// This route must not have a component or an ErrorBoundary. React Router refuses
// a POST from another website to a page, but not to a route without one. So the
// page is a route of its own.

// https://www.rfc-editor.org/rfc/rfc8058#section-3.2
const oneClickSchema = z.object({
  "List-Unsubscribe": z.literal("One-Click"),
});

export function loader({ params }: Route.LoaderArgs) {
  throw redirect(
    `/turn-off-emails/${encodeURIComponent(params.token)}/confirm`
  );
}

export async function action({ request, params }: Route.ActionArgs) {
  const { userId, type } = findTurnOffTarget(params.token);

  // Rejects if the body isn't a form.
  const formData = await request.formData().catch(() => new FormData());
  if (!parseFormData(formData, oneClickSchema).success) {
    throw data("Not an unsubscribe request.", { status: 400 });
  }

  try {
    await knockGateway.setEmailChoice(userId, type, false);
  } catch (error) {
    console.error("[turn-off link] Couldn't save:", error);
    throw data("Couldn't turn these emails off.", { status: 502 });
  }
  // Mail apps expect a blank page:
  // https://resend.com/docs/dashboard/emails/add-unsubscribe-to-transactional-emails
  return new Response(null, { status: 200 });
}
