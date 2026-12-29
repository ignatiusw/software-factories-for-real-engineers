import { useEffect, useState } from "react";
import {
  data,
  isRouteErrorResponse,
  Link,
  useFetcher,
  useSearchParams,
  type ShouldRevalidateFunctionArgs,
} from "react-router";
import { toast } from "sonner";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { AlertTriangle, Undo2 } from "lucide-react";
import type { Route } from "./+types/admin.refunds";
import { db } from "~/db";
import { RefundStatus, users, UserRole } from "~/db/schema";
import { getCurrentUserId } from "~/lib/session";
import { markRefundRequestAsReadInBackground } from "~/lib/change-notifications.server";
import {
  countStuckNotifications,
  sendDueNotificationsInBackground,
} from "~/lib/send-notifications.server";
import { parseFormData } from "~/lib/validation";
import {
  approveRefundRequest,
  declineRefundRequest,
  listPendingRefundRequests,
} from "~/lib/refunds.server";
import { findRefundDecision } from "~/lib/refund-decisions.server";
import { STUCK_AFTER_MINUTES } from "~/lib/notification-limits";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Skeleton } from "~/components/ui/skeleton";
import { Textarea } from "~/components/ui/textarea";
import {
  getLinkedRefundRequestId,
  withoutLinkedRefundRequestId,
} from "~/lib/refund-links";
import { cn, formatDuration, formatPrice } from "~/lib/utils";

const decisionSchema = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("approve"),
    refundId: z.coerce.number().int(),
    // Typed in dollars, stored in cents.
    amount: z
      .string()
      .trim()
      .regex(/^\d+(\.\d{1,2})?$/, "Enter an amount in dollars, like 49.99.")
      .transform((dollars) => Math.round(Number(dollars) * 100)),
  }),
  z.object({
    intent: z.literal("decline"),
    refundId: z.coerce.number().int(),
    declineReason: z
      .string()
      .trim()
      .min(10, "Tell the student a little more about why.")
      .max(1000, "Please keep the reason under 1000 characters."),
  }),
]);

async function requireAdminId(request: Request): Promise<number> {
  const currentUserId = await getCurrentUserId(request);

  if (!currentUserId) {
    throw data("Select a user from the DevUI panel to manage refund requests.", {
      status: 401,
    });
  }

  const currentUser = db
    .select()
    .from(users)
    .where(eq(users.id, currentUserId))
    .get();

  if (!currentUser || currentUser.role !== UserRole.Admin) {
    throw data("Only admins can access this page.", { status: 403 });
  }

  return currentUserId;
}

export function meta() {
  return [
    { title: "Refund Requests — Cadence" },
    { name: "description", content: "Approve or decline refund requests" },
  ];
}

/** What to show for a link to one request, or null if it doesn't exist. */
function describeLinkedRequest(
  refundId: number,
  adminId: number,
  pending: { id: number }[]
) {
  if (pending.some((row) => row.id === refundId)) {
    return { kind: "pending" as const, id: refundId };
  }

  const decision = findRefundDecision(refundId);
  if (!decision) return null;

  // Picked field by field: whatever is returned here reaches the browser.
  return {
    kind: "decided" as const,
    status: decision.status,
    amountRefunded: decision.amountRefunded,
    declineReason: decision.declineReason,
    decidedAt: decision.decidedAt,
    adminName: decision.adminName,
    studentName: decision.studentName,
    courseTitle: decision.courseTitle,
    isOwnDecision: decision.adminId === adminId,
  };
}

export async function loader({ request, url }: Route.LoaderArgs) {
  const adminId = await requireAdminId(request);
  const pending = listPendingRefundRequests();
  const linkedId = getLinkedRefundRequestId(url.searchParams);

  return {
    stuckNotifications: countStuckNotifications(),
    linkedRequest:
      linkedId === null
        ? null
        : describeLinkedRequest(linkedId, adminId, pending),
    requests: pending.map((row) => ({
      id: row.id,
      reason: row.reason,
      requestedAt: row.requestedAt,
      purchasedAt: row.purchase.createdAt,
      amountPaid: row.purchase.amountPaid,
      studentName: row.studentName,
      studentEmail: row.studentEmail,
      courseTitle: row.courseTitle,
      courseSlug: row.courseSlug,
      progress: row.progress,
      terms: row.terms,
      isOwnRequest: row.purchase.userId === adminId,
    })),
  };
}

export async function action({ request }: Route.ActionArgs) {
  const adminId = await requireAdminId(request);
  const parsed = parseFormData(await request.formData(), decisionSchema);

  if (!parsed.success) {
    return data(
      { error: Object.values(parsed.errors)[0] ?? "Invalid input." },
      { status: 400 }
    );
  }

  const decision = parsed.data;
  const result =
    decision.intent === "approve"
      ? approveRefundRequest(decision.refundId, adminId, decision.amount)
      : declineRefundRequest(
          decision.refundId,
          adminId,
          decision.declineReason
        );

  if (!result.ok) {
    return data({ error: result.error }, { status: result.status });
  }

  sendDueNotificationsInBackground();
  markRefundRequestAsReadInBackground(decision.refundId);

  return {
    success:
      decision.intent === "approve"
        ? "Refund request approved."
        : "Refund request declined.",
  };
}

// A 409 means the page is out of date: the request was already decided, or a
// seat was claimed. React Router skips revalidation after an error by default.
export function shouldRevalidate({
  actionStatus,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  return actionStatus === 409 || defaultShouldRevalidate;
}

type RefundRequest = Route.ComponentProps["loaderData"]["requests"][number];
type LinkedRequest = NonNullable<
  Route.ComponentProps["loaderData"]["linkedRequest"]
>;
type DecidedRequest = Extract<LinkedRequest, { kind: "decided" }>;
type DecisionFetcher = ReturnType<
  typeof useFetcher<{ error?: string; success?: string }>
>;

// Dates are in UTC so that the server and the browser write the same one.
function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function requestCardId(refundId: number) {
  return `refund-request-${refundId}`;
}

const HIGHLIGHT_MS = 2500;

/** Scrolls to the pending request a link points at. Returns its ID briefly. */
function useHighlightedRequest(linkedPendingId: number | null) {
  const [highlightedId, setHighlightedId] = useState<number | null>(null);
  const [, setSearchParams] = useSearchParams();

  useEffect(() => {
    if (linkedPendingId === null) return;

    document
      .getElementById(requestCardId(linkedPendingId))
      ?.scrollIntoView({ block: "center" });
    setHighlightedId(linkedPendingId);

    // The link has done its job. Left in place, it would show the "You
    // approved" notice as soon as this admin decided the request.
    setSearchParams(withoutLinkedRefundRequestId, {
      replace: true,
      preventScrollReset: true,
    });
  }, [linkedPendingId, setSearchParams]);

  useEffect(() => {
    if (highlightedId === null) return;
    const timer = setTimeout(() => setHighlightedId(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlightedId]);

  return highlightedId;
}

function DecidedNotice({ decision }: { decision: DecidedRequest }) {
  const decidedOn = new Date(decision.decidedAt).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });

  return (
    <p
      role="status"
      className="mb-6 whitespace-pre-wrap break-words rounded-lg border bg-muted p-4 text-sm"
    >
      {decision.isOwnDecision ? "You" : decision.adminName} {decision.status}{" "}
      {decision.studentName}&apos;s refund request for{" "}
      <strong>{decision.courseTitle}</strong> on {decidedOn}.{" "}
      {decision.status === RefundStatus.Approved
        ? `${formatPrice(decision.amountRefunded)} was refunded.`
        : `Reason: ${decision.declineReason}`}
    </p>
  );
}

function StuckNotificationsNotice({
  waiting,
  failed,
}: Route.ComponentProps["loaderData"]["stuckNotifications"]) {
  if (waiting === 0 && failed === 0) return null;

  return (
    <div
      role="status"
      className="mb-6 flex gap-3 rounded-lg border border-destructive/50 p-4 text-sm"
    >
      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div>
        <p className="font-medium">
          Some notifications haven&apos;t been sent
        </p>
        <p className="mt-1 text-muted-foreground">
          {waiting > 0 &&
            `${waiting} ${waiting === 1 ? "has" : "have"} waited more than ${STUCK_AFTER_MINUTES} minutes and ${waiting === 1 ? "is" : "are"} still being retried. `}
          {failed > 0 &&
            `${failed} failed for good and won't be tried again. `}
          The server log says why.
        </p>
      </div>
    </div>
  );
}

function describeConsequence({ terms, studentName }: RefundRequest) {
  if (terms.isTeamPurchase) {
    const seats =
      terms.unclaimedSeats === 1
        ? "the coupon for 1 unclaimed seat"
        : `the coupons for all ${terms.unclaimedSeats} unclaimed seats`;
    return `This immediately stops ${seats} from working. Nobody who already has access loses it.`;
  }

  return terms.endsEnrollment
    ? `This immediately ends ${studentName}'s access to the course, even if the refund is partial.`
    : `${studentName} also has a claimed team seat on this course, so they keep their access.`;
}

function RequestCard({
  request,
  isHighlighted,
  fetcher,
}: {
  request: RefundRequest;
  isHighlighted: boolean;
  fetcher: DecisionFetcher;
}) {
  const [step, setStep] = useState<"idle" | "approve" | "confirm" | "decline">(
    "idle"
  );
  const [amount, setAmount] = useState("");
  const { progress, terms } = request;
  const isBusy = fetcher.state !== "idle";
  const completedPercent =
    progress.totalLessons === 0
      ? 0
      : Math.round((progress.completedLessons / progress.totalLessons) * 100);
  const maxDollars = (terms.maxAmount / 100).toFixed(2);

  // A rejected approval goes back to the amount, where it can be corrected.
  useEffect(() => {
    if (fetcher.data?.error) {
      setStep((current) => (current === "confirm" ? "approve" : current));
    }
  }, [fetcher.data]);

  const facts = [
    { label: "Amount paid", value: formatPrice(request.amountPaid) },
    { label: "Purchased", value: formatDate(request.purchasedAt) },
    {
      label: "Lessons completed",
      value: `${completedPercent}% (${progress.completedLessons} of ${progress.totalLessons})`,
    },
    {
      label: "Watched",
      value: formatDuration(
        Math.round(progress.secondsWatched / 60),
        true,
        false,
        false
      ),
    },
  ];

  return (
    <Card
      id={requestCardId(request.id)}
      className={cn(
        "transition-shadow duration-700",
        isHighlighted && "ring-3 ring-primary"
      )}
    >
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold">{request.studentName}</h2>
            <p className="text-sm text-muted-foreground">
              {request.studentEmail}
            </p>
          </div>
          <p className="text-sm text-muted-foreground">
            Requested {formatDate(request.requestedAt)}
          </p>
        </div>

        <p className="text-sm">
          <Link
            to={`/courses/${request.courseSlug}`}
            className="font-medium hover:underline"
          >
            {request.courseTitle}
          </Link>
          {terms.isTeamPurchase && (
            <span className="text-muted-foreground">
              {" "}
              · Team purchase, {terms.unclaimedSeats} of {terms.totalSeats}{" "}
              {terms.totalSeats === 1 ? "seat" : "seats"} unclaimed
            </span>
          )}
        </p>

        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {facts.map((fact) => (
            <div key={fact.label}>
              <dt className="text-xs text-muted-foreground">{fact.label}</dt>
              <dd className="text-sm font-medium">{fact.value}</dd>
            </div>
          ))}
        </dl>

        <blockquote className="whitespace-pre-wrap break-words border-l-2 pl-3 text-sm">
          {request.reason}
        </blockquote>

        {request.isOwnRequest ? (
          <p className="text-sm text-muted-foreground">
            This is your own request, so another admin has to decide it.
          </p>
        ) : (
          <div className="border-t pt-4">
            {step === "idle" && (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    disabled={isBusy || terms.maxAmount <= 0}
                    onClick={() => {
                      setAmount(maxDollars);
                      setStep("approve");
                    }}
                  >
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isBusy}
                    onClick={() => setStep("decline")}
                  >
                    Decline
                  </Button>
                </div>
                {terms.maxAmount <= 0 && (
                  <p className="text-sm text-muted-foreground">
                    {terms.isTeamPurchase
                      ? "Every seat has been claimed, so this can only be declined."
                      : "Nothing was paid, so this can only be declined."}
                  </p>
                )}
              </div>
            )}

            {step === "approve" && (
              <form
                className="space-y-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  setStep("confirm");
                }}
              >
                <div className="space-y-1.5">
                  <Label htmlFor={`amount-${request.id}`}>
                    Refund amount in dollars
                  </Label>
                  <Input
                    id={`amount-${request.id}`}
                    type="number"
                    min="0.01"
                    max={maxDollars}
                    step="0.01"
                    required
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    className="max-w-40"
                  />
                  <p className="text-xs text-muted-foreground">
                    Up to {formatPrice(terms.maxAmount)}
                    {terms.isTeamPurchase && " for the unclaimed seats"}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button type="submit" size="sm">
                    Continue
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setStep("idle")}
                  >
                    Back
                  </Button>
                </div>
              </form>
            )}

            {step === "confirm" && (
              <fetcher.Form method="post" className="space-y-3">
                <input type="hidden" name="intent" value="approve" />
                <input type="hidden" name="refundId" value={request.id} />
                <input type="hidden" name="amount" value={amount} />
                <p className="text-sm font-medium">
                  Refund ${Number(amount).toFixed(2)} to {request.studentName}?
                </p>
                <p className="text-sm text-muted-foreground">
                  {describeConsequence(request)} You can&apos;t undo this.
                </p>
                <div className="flex gap-2">
                  <Button
                    type="submit"
                    size="sm"
                    variant="destructive"
                    disabled={isBusy}
                  >
                    {isBusy ? "Approving..." : "Approve refund"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={isBusy}
                    onClick={() => setStep("approve")}
                  >
                    Back
                  </Button>
                </div>
              </fetcher.Form>
            )}

            {step === "decline" && (
              <fetcher.Form method="post" className="space-y-3">
                <input type="hidden" name="intent" value="decline" />
                <input type="hidden" name="refundId" value={request.id} />
                <div className="space-y-1.5">
                  <Label htmlFor={`decline-reason-${request.id}`}>
                    Why are you declining?
                  </Label>
                  <Textarea
                    id={`decline-reason-${request.id}`}
                    name="declineReason"
                    required
                    minLength={10}
                    maxLength={1000}
                  />
                  <p className="text-xs text-muted-foreground">
                    {request.studentName} will see this.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button type="submit" size="sm" disabled={isBusy}>
                    {isBusy ? "Declining..." : "Decline request"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={isBusy}
                    onClick={() => setStep("idle")}
                  >
                    Back
                  </Button>
                </div>
              </fetcher.Form>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function HydrateFallback() {
  return (
    <div className="mx-auto max-w-4xl p-6 lg:p-8">
      <Skeleton className="mb-2 h-9 w-52" />
      <Skeleton className="mb-8 h-5 w-72" />
      <div className="space-y-4">
        {Array.from({ length: 2 }).map((_, i) => (
          <Skeleton key={i} className="h-56 w-full" />
        ))}
      </div>
    </div>
  );
}

export default function AdminRefunds({ loaderData }: Route.ComponentProps) {
  const { requests, linkedRequest, stuckNotifications } = loaderData;
  const highlightedId = useHighlightedRequest(
    linkedRequest?.kind === "pending" ? linkedRequest.id : null
  );
  // Held here, not in the card: a decided request's card disappears before it
  // could show the result.
  const fetcher = useFetcher<{ error?: string; success?: string }>();

  useEffect(() => {
    if (fetcher.data?.success) toast.success(fetcher.data.success);
    if (fetcher.data?.error) toast.error(fetcher.data.error);
  }, [fetcher.data]);

  return (
    <div className="mx-auto max-w-4xl p-6 lg:p-8">
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">
          Home
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">Refund Requests</span>
      </nav>

      <div className="mb-8">
        <h1 className="text-3xl font-bold">Refund Requests</h1>
        <p className="mt-1 text-muted-foreground">
          {requests.length === 0
            ? "Requests appear here when a student asks for a refund"
            : `${requests.length} pending, oldest first`}
        </p>
      </div>

      <StuckNotificationsNotice {...stuckNotifications} />

      {linkedRequest?.kind === "decided" && (
        <DecidedNotice decision={linkedRequest} />
      )}

      {requests.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center">
            <Undo2 className="mx-auto mb-3 size-8 text-muted-foreground/50" />
            <p className="text-muted-foreground">No pending refund requests.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {requests.map((request) => (
            <RequestCard
              key={request.id}
              request={request}
              isHighlighted={request.id === highlightedId}
              fetcher={fetcher}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading refund requests.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 401) {
      title = "Sign in required";
    } else if (error.status === 403) {
      title = "Access denied";
    } else {
      title = `Error ${error.status}`;
    }
    message = typeof error.data === "string" ? error.data : error.statusText;
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <Link to="/">
          <Button>Go Home</Button>
        </Link>
      </div>
    </div>
  );
}
