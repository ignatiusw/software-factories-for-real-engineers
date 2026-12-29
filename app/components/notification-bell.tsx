import {
  Component,
  useCallback,
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { Popover } from "radix-ui";
import { useRevalidator } from "react-router";
import { BellButton, COULD_NOT_LOAD } from "~/components/bell-button";
import type { KnockBellProps } from "~/components/knock-bell";
import type { FeedAccess } from "~/lib/knock-gateway.server";

// ─── The bell ───
// Knock's part is big and only works in the browser, so it loads after the
// page, and only if Knock is set up. Until then, and if it fails, this file
// draws the bell.

/** What /api/knock-token answers. */
type TokenAnswer = { userId: number; feed: FeedAccess | null };

type BellState =
  | { status: "loading" | "not-set-up" | "failed" }
  | {
      status: "ready";
      KnockBell: ComponentType<KnockBellProps>;
      access: FeedAccess;
    };

/** How long to wait before each try at getting a new token. */
const REFRESH_WAITS_MS = [0, 5_000, 30_000, 120_000];

/** Another tab signed out, or signed in as somebody else. */
class SessionChangedError extends Error {}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Only show this to someone who is signed in. */
export function NotificationBell({ userId }: { userId: number }) {
  // The key drops the last person's token and rows when the user is switched.
  return <BellFor key={userId} userId={userId} />;
}

function BellFor({ userId }: { userId: number }) {
  const [bell, setBell] = useState<BellState>({ status: "loading" });
  const [attempt, setAttempt] = useState(1);
  const { revalidate } = useRevalidator();

  // These two must stay the same between renders, or Knock reconnects.
  const getAccess = useCallback(async () => {
    const response = await fetch("/api/knock-token");
    const signedOut = response.status === 401;
    if (!signedOut && !response.ok) {
      throw new Error(`No token for the bell: ${response.status}`);
    }

    const answer: TokenAnswer | null = signedOut ? null : await response.json();
    if (answer?.userId !== userId) {
      // Brings the page up to date, which replaces or removes this bell.
      void revalidate();
      throw new SessionChangedError("Someone else is signed in now.");
    }
    return answer.feed;
  }, [userId, revalidate]);

  const getNewToken = useCallback(async () => {
    // Knock only asks once, so the retries have to happen here.
    for (const ms of REFRESH_WAITS_MS) {
      await wait(ms);
      try {
        return (await getAccess())?.token;
      } catch (error) {
        if (error instanceof SessionChangedError) return;
        console.error(error);
      }
    }
  }, [getAccess]);

  useEffect(() => {
    let isCurrent = true;

    async function load(): Promise<BellState> {
      const access = await getAccess();
      if (!access) return { status: "not-set-up" };
      const { KnockBell } = await import("~/components/knock-bell");
      return { status: "ready", KnockBell, access };
    }

    load()
      .catch((error: unknown): BellState => {
        console.error(error);
        return { status: "failed" };
      })
      .then((next) => {
        if (isCurrent) setBell(next);
      });

    return () => {
      isCurrent = false;
    };
  }, [getAccess, attempt]);

  switch (bell.status) {
    case "loading":
      return <BellButton disabled />;
    case "not-set-up":
      return (
        <MessageBell>
          Notifications aren't set up here. Add Knock keys to <code>.env</code>.
        </MessageBell>
      );
    case "failed":
      return (
        // Closing it tries again, ready for the next time it's opened.
        <MessageBell onClose={() => setAttempt((last) => last + 1)}>
          {COULD_NOT_LOAD}
        </MessageBell>
      );
    case "ready":
      return (
        <BellErrorBoundary>
          <bell.KnockBell access={bell.access} getNewToken={getNewToken} />
        </BellErrorBoundary>
      );
  }
}

/** A bell with a message where the list would be. */
function MessageBell({
  children,
  onClose,
}: {
  children: ReactNode;
  onClose?: () => void;
}) {
  return (
    <Popover.Root onOpenChange={(open) => !open && onClose?.()}>
      <Popover.Trigger asChild>
        <BellButton />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label="Notifications"
          align="start"
          sideOffset={8}
          collisionPadding={8}
          className="z-50 w-72 rounded-lg border bg-popover p-4 text-sm text-popover-foreground shadow-md"
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Keeps a mistake in Knock's part from replacing the whole page. */
class BellErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? (
      <MessageBell>{COULD_NOT_LOAD}</MessageBell>
    ) : (
      this.props.children
    );
  }
}
