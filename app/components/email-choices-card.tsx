import { Suspense, useEffect, useState } from "react";
import { Await, useFetcher } from "react-router";
import { toast } from "sonner";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { Label } from "~/components/ui/label";
import { Skeleton } from "~/components/ui/skeleton";
import { Switch } from "~/components/ui/switch";
import { NotificationType } from "~/db/schema";
import type { OptionalEmailType } from "~/lib/email-choices";

type EmailChoice = { type: OptionalEmailType; on: boolean };

const WORDING: Record<
  OptionalEmailType,
  { label: string; description: string }
> = {
  [NotificationType.NewReply]: {
    label: "Replies",
    description: "When someone replies in a thread you've commented in.",
  },
  [NotificationType.NewQuestion]: {
    label: "New questions",
    description: "When someone asks a question on one of your courses.",
  },
  [NotificationType.RefundRequest]: {
    label: "New refund requests",
    description: "When a student asks for a refund.",
  },
};

/** Shown at once, and fills in when Knock answers. */
export function EmailChoicesCard({
  choices,
}: {
  choices: Promise<EmailChoice[]>;
}) {
  return (
    <Card className="mt-8 max-w-md">
      <CardHeader>
        <h2 className="text-lg font-semibold">Email notifications</h2>
        <p className="text-sm text-muted-foreground">
          Refund decisions are always emailed. Notifications always appear in
          the bell.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <Suspense fallback={<Skeleton className="h-10 w-full" />}>
          <Await
            resolve={choices}
            errorElement={
              <p role="alert" className="text-sm">
                Your email choices couldn't load. Try again later.
              </p>
            }
          >
            {(loaded) =>
              loaded.map((choice) => (
                <EmailChoiceSwitch key={choice.type} {...choice} />
              ))
            }
          </Await>
        </Suspense>
      </CardContent>
    </Card>
  );
}

function EmailChoiceSwitch({ type, on: initiallyOn }: EmailChoice) {
  const fetcher = useFetcher<{ success?: boolean }>();
  const [on, setOn] = useState(initiallyOn);
  const { label, description } = WORDING[type];
  const isSaving = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.data && !fetcher.data.success) {
      setOn((current) => !current);
      toast.error("Couldn't save. Try again.");
    }
  }, [fetcher.data]);

  function change(next: boolean) {
    // One change at a time, so that they can't be saved in the wrong order.
    // Disabling the switch instead would take the keyboard's focus away.
    if (isSaving) return;
    setOn(next);
    void fetcher.submit(
      { intent: "set-email-choice", type, on: String(next) },
      { method: "post" }
    );
  }

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="space-y-1">
        <Label htmlFor={`email-${type}`}>{label}</Label>
        <p
          id={`email-${type}-description`}
          className="text-sm text-muted-foreground"
        >
          {description}
        </p>
      </div>
      <Switch
        id={`email-${type}`}
        aria-describedby={`email-${type}-description`}
        aria-busy={isSaving}
        checked={on}
        onCheckedChange={change}
      />
    </div>
  );
}
