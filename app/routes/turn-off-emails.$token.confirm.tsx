import {
  data,
  Form,
  isRouteErrorResponse,
  Link,
  useNavigation,
} from "react-router";
import { z } from "zod";
import type { Route } from "./+types/turn-off-emails.$token.confirm";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import { NotificationType } from "~/db/schema";
import { emailOnSchema, type OptionalEmailType } from "~/lib/email-choices";
import { knockGateway } from "~/lib/knock-gateway.server";
import { findTurnOffTarget } from "~/lib/turn-off-links.server";
import { parseFormData } from "~/lib/validation";

// Where the link in an email leads. Works signed out, and sits outside the app's
// layout because that shows who is signed in. An email can be forwarded, so
// never show who the link is for.

const choiceSchema = z.object({
  on: emailOnSchema,
});

/** What a failure to save carries, so that the page can offer to try again. */
const notSavedSchema = z.object({ on: z.boolean() });
type NotSaved = z.infer<typeof notSavedSchema>;

const WORDING: Record<OptionalEmailType, { emails: string; news: string }> = {
  [NotificationType.NewReply]: { emails: "reply emails", news: "replies" },
  [NotificationType.NewQuestion]: {
    emails: "question emails",
    news: "questions",
  },
  [NotificationType.RefundRequest]: {
    emails: "refund request emails",
    news: "refund requests",
  },
};

export function meta() {
  return [{ title: "Email notifications — Cadence" }];
}

export function loader({ params }: Route.LoaderArgs) {
  return { type: findTurnOffTarget(params.token).type };
}

export async function action({ request, params }: Route.ActionArgs) {
  const { userId, type } = findTurnOffTarget(params.token);

  const parsed = parseFormData(await request.formData(), choiceSchema);
  if (!parsed.success) throw data("Invalid choice.", { status: 400 });
  const { on } = parsed.data;

  try {
    await knockGateway.setEmailChoice(userId, type, on);
  } catch (error) {
    console.error("[turn-off link] Couldn't save:", error);
    throw data<NotSaved>({ on }, { status: 502 });
  }
  return { on };
}

const capitalize = (text: string) => text[0].toUpperCase() + text.slice(1);

export default function TurnOffEmails({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { emails, news } = WORDING[loaderData.type];

  if (!actionData) {
    return (
      <Page
        heading={`Turn off ${emails}?`}
        details={`You'll still see new ${news} in the bell on Cadence.`}
      >
        <ChoiceButton on={false}>Turn off these emails</ChoiceButton>
      </Page>
    );
  }

  return actionData.on ? (
    <Page heading={`${capitalize(emails)} are back on.`}>
      <ChoiceButton on={false}>Turn off these emails</ChoiceButton>
    </Page>
  ) : (
    <Page heading={`${capitalize(emails)} are off.`}>
      <ChoiceButton on={true}>Turn them back on</ChoiceButton>
    </Page>
  );
}

/** Works without JavaScript, as mail apps' own browsers may not run it. */
function ChoiceButton({ on, children }: { on: boolean; children: string }) {
  const isSaving = useNavigation().state !== "idle";
  return (
    <Form method="post" replace>
      <input type="hidden" name="on" value={String(on)} />
      <Button type="submit" disabled={isSaving}>
        {isSaving ? "Saving..." : children}
      </Button>
    </Form>
  );
}

function Page({
  heading,
  details,
  isFailure = false,
  children,
}: {
  heading: string;
  isFailure?: boolean;
  details?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <main className="w-full max-w-md text-center">
        <Link to="/" className="text-2xl font-bold tracking-tight">
          Cadence
        </Link>
        <Card className="mt-8">
          <CardContent className="space-y-4 p-6">
            {/* Read out when it changes, after a button is pressed. A failure
                replaces the whole page, so it has to be an alert. */}
            <div
              role={isFailure ? "alert" : undefined}
              aria-live={isFailure ? undefined : "polite"}
              className="space-y-2"
            >
              <h1 className="text-lg font-semibold">{heading}</h1>
              {details && <p className="text-muted-foreground">{details}</p>}
            </div>
            {children}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <Page
        heading="This link doesn't work."
        details={
          <>
            You can change your emails in{" "}
            <Link to="/settings" className="underline">
              Settings
            </Link>
            .
          </>
        }
      />
    );
  }
  if (isRouteErrorResponse(error) && error.status === 502) {
    const notSaved = notSavedSchema.safeParse(error.data);
    if (notSaved.success) {
      const { on } = notSaved.data;
      return (
        <Page
          isFailure
          heading={`We couldn't turn these emails ${on ? "back on" : "off"} just now.`}
        >
          <ChoiceButton on={on}>Try again</ChoiceButton>
        </Page>
      );
    }
  }
  return <Page heading="Something went wrong." details="Try the link again." />;
}
