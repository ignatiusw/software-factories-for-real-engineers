import { useRef, useEffect } from "react";
import { useFetcher } from "react-router";
import { toast } from "sonner";
import { z } from "zod";
import type { Route } from "./+types/settings";
import { getCurrentUserId } from "~/lib/session";
import { parseFormData } from "~/lib/validation";
import {
  emailOnSchema,
  emailTypesFor,
  OPTIONAL_EMAIL_TYPES,
} from "~/lib/email-choices";
import { knockGateway } from "~/lib/knock-gateway.server";
import { EmailChoicesCard } from "~/components/email-choices-card";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Textarea } from "~/components/ui/textarea";
import {
  UserRole,
  RefundStatus,
  users,
  courses,
  purchases,
  refunds,
} from "~/db/schema";
import { AlertTriangle } from "lucide-react";
import {
  data,
  isRouteErrorResponse,
  Link,
  type ShouldRevalidateFunctionArgs,
} from "react-router";
import { db } from "~/db";
import { desc, eq } from "drizzle-orm";
import { cn, formatPrice } from "~/lib/utils";

const settingsSchema = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("save-profile"),
    name: z.string().trim().min(1, "Name cannot be empty."),
    bio: z.string().trim().optional(),
  }),
  z.object({
    intent: z.literal("set-email-choice"),
    type: z.enum(OPTIONAL_EMAIL_TYPES),
    on: emailOnSchema,
  }),
]);

function findEmailTypes(user: { id: number; role: UserRole }) {
  const course = db
    .select({ id: courses.id })
    .from(courses)
    .where(eq(courses.instructorId, user.id))
    .limit(1)
    .get();
  return emailTypesFor({ role: user.role, teachesCourse: Boolean(course) });
}

/** The switches this person sees. Rejects if Knock can't be reached. */
async function loadEmailChoices(user: { id: number; role: UserRole }) {
  try {
    const choices = await knockGateway.getEmailChoices(user.id);
    return findEmailTypes(user).map((type) => ({
      type,
      on: choices[type],
    }));
  } catch (error) {
    console.error("[email choices] Couldn't load:", error);
    throw error;
  }
}

export function meta() {
  return [
    { title: "Settings — Cadence" },
    { name: "description", content: "Edit your profile details" },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const currentUserId = await getCurrentUserId(request);

  if (!currentUserId) {
    throw data("Select a user from the DevUI panel to edit your details.", {
      status: 401,
    });
  }

  const currentUser = db
    .select()
    .from(users)
    .where(eq(users.id, currentUserId))
    .get();

  if (!currentUser) {
    throw data("User not found.", { status: 404 });
  }

  const refundRequests = db
    .select({
      id: refunds.id,
      courseTitle: courses.title,
      courseSlug: courses.slug,
      amountPaid: purchases.amountPaid,
      reason: refunds.reason,
      requestedAt: refunds.requestedAt,
      status: refunds.status,
      amountRefunded: refunds.amountRefunded,
      declineReason: refunds.declineReason,
    })
    .from(refunds)
    .innerJoin(purchases, eq(refunds.purchaseId, purchases.id))
    .innerJoin(courses, eq(purchases.courseId, courses.id))
    .where(eq(purchases.userId, currentUserId))
    .orderBy(desc(refunds.requestedAt), desc(refunds.id))
    .all();

  // Not awaited, so that the page doesn't wait for Knock.
  const emailChoices = loadEmailChoices(currentUser);
  // The page handles a failure. This only stops one that comes before React
  // Router is listening from crashing the server.
  emailChoices.catch(() => {});

  return {
    emailChoices,
    user: {
      id: currentUser.id,
      name: currentUser.name,
      email: currentUser.email,
      bio: currentUser.bio,
      role: currentUser.role,
    },
    refundRequests,
  };
}

export async function action({ request }: Route.ActionArgs) {
  const currentUserId = await getCurrentUserId(request);

  if (!currentUserId) {
    throw data("You must be logged in.", { status: 401 });
  }

  const currentUser = db
    .select()
    .from(users)
    .where(eq(users.id, currentUserId))
    .get();
  if (!currentUser) {
    throw data("User not found.", { status: 404 });
  }

  const formData = await request.formData();
  const parsed = parseFormData(formData, settingsSchema);

  if (!parsed.success) {
    return data({ errors: parsed.errors }, { status: 400 });
  }

  if (parsed.data.intent === "set-email-choice") {
    const { type, on } = parsed.data;
    if (!findEmailTypes(currentUser).includes(type)) {
      throw data("You don't get these emails.", { status: 403 });
    }
    try {
      await knockGateway.setEmailChoice(currentUser.id, type, on);
    } catch (error) {
      console.error("[email choices] Couldn't save:", error);
      throw data("Couldn't save. Try again.", { status: 502 });
    }
    return { success: true };
  }

  const { name, bio } = parsed.data;

  db
    .update(users)
    .set({ name, email: currentUser.email, bio: bio || null })
    .where(eq(users.id, currentUser.id))
    .returning()
    .get();
  return { success: true };
}

/**
 * Turns any failure to save an email choice into an answer, so that the switch
 * can say so. Thrown, it would replace the whole of Settings.
 */
export async function clientAction({
  request,
  serverAction,
}: Route.ClientActionArgs) {
  // A copy, because the server needs the form too.
  const formData = await request.clone().formData();
  if (formData.get("intent") !== "set-email-choice") return serverAction();

  try {
    return await serverAction();
  } catch (error) {
    console.error("[email choices] Couldn't save:", error);
    // With a failed status, React Router doesn't reload the layout. If Cadence
    // can't be reached, that would fail and replace the page as well.
    return data({ success: false }, { status: 502 });
  }
}

// The switch already shows the new choice, so don't ask Knock for it again.
export function shouldRevalidate({
  formData,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  if (formData?.get("intent") === "set-email-choice") return false;
  return defaultShouldRevalidate;
}

const REFUND_STATUS_BADGES: Record<
  RefundStatus,
  { label: string; className: string }
> = {
  [RefundStatus.Requested]: {
    label: "Pending",
    className:
      "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
  },
  [RefundStatus.Approved]: {
    label: "Approved",
    className:
      "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400",
  },
  [RefundStatus.Declined]: {
    label: "Declined",
    className:
      "bg-gray-100 text-gray-800 dark:bg-gray-900/30 dark:text-gray-400",
  },
};

function RefundStatusBadge({ status }: { status: RefundStatus }) {
  const { label, className } = REFUND_STATUS_BADGES[status];
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium",
        className
      )}
    >
      {label}
    </span>
  );
}

export default function Settings({ loaderData }: Route.ComponentProps) {
  const { user, refundRequests, emailChoices } = loaderData;
  const pendingCount = refundRequests.filter(
    (refundRequest) => refundRequest.status === RefundStatus.Requested
  ).length;
  const fetcher = useFetcher();
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.success) {
      toast.success("Profile updated successfully.");
    }
    if (fetcher.state === "idle" && fetcher.data?.errors) {
      const firstError = Object.values(fetcher.data.errors)[0] as string | undefined;
      if (firstError) toast.error(firstError);
    }
  }, [fetcher.state, fetcher.data]);

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      {/* Breadcrumb */}
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">
          Home
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">Settings</span>
      </nav>

      <div className="mb-8">
        <h1 className="text-3xl font-bold">Settings</h1>
        <p className="mt-1 text-muted-foreground">
          Update your profile details
        </p>
      </div>

      <Card className="max-w-md">
        <CardHeader>
          <h2 className="text-lg font-semibold">Profile</h2>
        </CardHeader>
        <CardContent>
          <fetcher.Form method="post" className="space-y-4">
            <input type="hidden" name="intent" value="save-profile" />
            <div className="space-y-2">
              <Label htmlFor="name">Name</Label>
              <Input
                ref={nameInputRef}
                id="name"
                name="name"
                type="text"
                defaultValue={user.name}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                value={user.email}
                disabled
                className="text-muted-foreground"
              />
              <p className="text-xs text-muted-foreground">
                Email cannot be changed.
              </p>
            </div>
            {user.role === UserRole.Instructor && (
              <div className="space-y-2">
                <Label htmlFor="bio">Bio</Label>
                <Textarea
                  id="bio"
                  name="bio"
                  rows={4}
                  defaultValue={user.bio ?? ""}
                  placeholder="Tell students about yourself..."
                />
                <p className="text-xs text-muted-foreground">
                  Your bio is shown on your course pages.
                </p>
              </div>
            )}
            <Button
              type="submit"
              disabled={fetcher.state !== "idle"}
            >
              {fetcher.state !== "idle" ? "Saving..." : "Save Changes"}
            </Button>
          </fetcher.Form>
        </CardContent>
      </Card>

      {/* The key drops the last person's choices when the user is switched. */}
      <EmailChoicesCard key={user.id} choices={emailChoices} />

      {refundRequests.length > 0 && (
        <Card className="mt-8 max-w-md">
          <CardHeader>
            <h2 className="text-lg font-semibold">Refund Requests</h2>
            <p className="text-sm text-muted-foreground">
              {pendingCount === 0
                ? "All your refund requests have been decided."
                : pendingCount === 1
                  ? "One refund request is waiting for a decision."
                  : `${pendingCount} refund requests are waiting for a decision.`}
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            {refundRequests.map((refundRequest) => (
              <div key={refundRequest.id} className="rounded-md border p-3">
                <div className="flex items-start justify-between gap-3">
                  <Link
                    to={`/courses/${refundRequest.courseSlug}`}
                    className="font-medium hover:underline"
                  >
                    {refundRequest.courseTitle}
                  </Link>
                  <RefundStatusBadge status={refundRequest.status} />
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  Paid {formatPrice(refundRequest.amountPaid)} · requested{" "}
                  {new Date(refundRequest.requestedAt).toLocaleDateString()}
                </p>
                <p className="mt-2 text-sm">{refundRequest.reason}</p>
                {refundRequest.status === RefundStatus.Approved && (
                  <p className="mt-2 text-sm font-medium">
                    Refund of {formatPrice(refundRequest.amountRefunded)}
                  </p>
                )}
                {refundRequest.declineReason && (
                  <p className="mt-2 text-sm text-muted-foreground">
                    <span className="font-medium text-foreground">
                      Why it was declined:
                    </span>{" "}
                    {refundRequest.declineReason}
                  </p>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 401) {
      title = "Sign in required";
      message =
        typeof error.data === "string"
          ? error.data
          : "Please select a user from the DevUI panel.";
    } else if (error.status === 404) {
      title = "User not found";
      message =
        typeof error.data === "string" ? error.data : "User not found.";
    } else {
      title = `Error ${error.status}`;
      message =
        typeof error.data === "string" ? error.data : error.statusText;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <div className="flex items-center justify-center gap-3">
          <Link to="/">
            <Button>Go Home</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
