// PROTOTYPE. One Knock connection, drawn into whichever slots the current variant uses.
// Browser only and lazy-loaded.
import {
  KnockFeedProvider,
  KnockProvider,
  NotificationCell,
  NotificationFeed,
  NotificationFeedPopover,
  NotificationIconButton,
  useKnockFeed,
  type NotificationFeedProps,
} from "@knocklabs/react";
import "@knocklabs/react/dist/index.css";
import "./knock-theme.css";
import { Bell, Check, CheckCheck, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router";
import { UserAvatar } from "~/components/user-avatar";
import { cn, formatRelativeTime } from "~/lib/utils";
import { describe, type EventData } from "./events";
import type { Variant } from "./switcher";

type Item = Parameters<NonNullable<NotificationFeedProps["renderItem"]>>[0]["item"];
export type KnockBrowserConfig = { apiKey: string; feedId: string; userId: string };
export type Slots = {
  header: HTMLElement | null;
  topBar: HTMLElement | null;
  panel: HTMLElement | null;
  navCount: HTMLElement | null;
  page: HTMLElement | null;
};

const eventOf = (item: Item) => item.data as unknown as EventData;
const badge = (n: number) => (n > 9 ? "9+" : String(n));

function useIsDark() {
  const read = () => document.documentElement.classList.contains("dark");
  const [isDark, setIsDark] = useState(read);
  useEffect(() => {
    const observer = new MutationObserver(() => setIsDark(read()));
    observer.observe(document.documentElement, { attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);
  return isDark;
}

export default function KnockApp({
  config,
  variant,
  slots,
}: {
  config: KnockBrowserConfig;
  variant: Variant;
  slots: Slots;
}) {
  const isDark = useIsDark();
  return (
    <KnockProvider key={config.userId} apiKey={config.apiKey} user={{ id: config.userId }}>
      <KnockFeedProvider feedId={config.feedId} colorMode={isDark ? "dark" : "light"}>
        <PrototypeReset />
        {variant === "A" && slots.header && createPortal(<VariantA />, slots.header)}
        {variant === "B" && slots.topBar && slots.panel && (
          <VariantB topBar={slots.topBar} panel={slots.panel} />
        )}
        {variant === "C" && <VariantC navCount={slots.navCount} page={slots.page} />}
      </KnockFeedProvider>
    </KnockProvider>
  );
}

// The pink bar's "Make 3 unread" button.
function PrototypeReset() {
  const { feedClient } = useKnockFeed();
  useEffect(() => {
    const reset = async () => {
      const newest = feedClient.store.getState().items.slice(0, 3);
      await feedClient.markAsUnseen(newest);
      await feedClient.markAsUnread(newest);
      await feedClient.fetch();
    };
    window.addEventListener("prototype:unread", reset);
    return () => window.removeEventListener("prototype:unread", reset);
  }, [feedClient]);
  return null;
}

/* ---------- A: Knock's own bell, popover and rows, recoloured ---------- */

function VariantA() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  return (
    <>
      <NotificationIconButton ref={button} onClick={() => setOpen(!open)} />
      <NotificationFeedPopover
        buttonRef={button}
        isVisible={open}
        onClose={() => setOpen(false)}
        placement="bottom-start"
        onNotificationClick={(item) => {
          setOpen(false);
          navigate(eventOf(item).url);
        }}
        renderItem={({ item, ...props }) => (
          <NotificationCell key={item.id} {...props} item={asWorkflowWouldSend(item)} />
        )}
      />
    </>
  );
}

// Knock draws the HTML its workflow made. There's one test workflow, so stand in for the other four.
function asWorkflowWouldSend(item: Item): Item {
  const { actor, middle, subject } = describe(eventOf(item));
  const rendered = `<p>${actor ? `<strong>${actor}</strong> ` : ""}${middle} <strong>${subject}</strong></p>`;
  return {
    ...item,
    inserted_at: eventOf(item).at,
    blocks: [{ type: "markdown", name: "body", content: "", rendered }],
  };
}

/* ---------- B: top bar bell, side panel that stays open ---------- */

function VariantB({ topBar, panel }: { topBar: HTMLElement; panel: HTMLElement }) {
  const [open, setOpen] = useState(false);
  const { useFeedStore, feedClient } = useKnockFeed();
  const unread = useFeedStore((s) => s.metadata.unread_count);
  useEffect(() => void feedClient.fetch(), [feedClient]);

  return (
    <>
      {createPortal(
        <button
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-label={`Notifications, ${unread} unread`}
          className={cn(
            "relative rounded-md p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
            open && "bg-accent text-foreground"
          )}
        >
          <Bell className="size-5" />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">
              {badge(unread)}
            </span>
          )}
        </button>,
        topBar
      )}
      {open &&
        createPortal(
          <aside className="prototype-panel relative z-[60] flex h-screen w-96 flex-col border-l bg-background">
            <NotificationFeed
              renderHeader={() => (
                <div className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
                  <h2 className="flex-1 font-semibold">Notifications</h2>
                  {unread > 0 && (
                    <button
                      onClick={() => feedClient.markAllAsRead()}
                      className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <CheckCheck className="size-3.5" /> Mark all as read
                    </button>
                  )}
                  <button
                    aria-label="Close"
                    onClick={() => setOpen(false)}
                    className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              )}
              renderItem={({ item }) => <PanelRow key={item.id} item={item} />}
              EmptyComponent={
                <div className="px-8 py-20 text-center">
                  <Bell className="mx-auto size-8 text-muted-foreground/40" />
                  <p className="mt-3 text-sm font-medium">You're all caught up</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Replies to your comments and refund decisions show up here.
                  </p>
                </div>
              }
            />
          </aside>,
          panel
        )}
    </>
  );
}

function PanelRow({ item }: { item: Item }) {
  const { feedClient } = useKnockFeed();
  const event = eventOf(item);
  const { actor, middle, subject } = describe(event);
  const unread = !item.read_at;
  return (
    <div className={cn("group relative border-b", unread && "bg-blue-50 dark:bg-blue-950/40")}>
      <Link
        to={event.url}
        onClick={() => feedClient.markAsInteracted(item)}
        className="flex gap-3 py-3 pl-4 pr-11 hover:bg-accent/60"
      >
        <UserAvatar name={actor ?? "Cadence"} avatarUrl={null} className="shrink-0" />
        <span className="min-w-0 text-sm">
          <span className={cn("block", !unread && "text-muted-foreground")}>
            {actor && <span className="font-semibold">{actor} </span>}
            {middle} <span className="font-semibold">{subject}</span>
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{formatRelativeTime(event.at)}</span>
        </span>
      </Link>
      {unread && (
        <button
          title="Mark as read"
          aria-label="Mark as read"
          onClick={() => feedClient.markAsRead(item)}
          className="absolute right-3 top-3 flex size-6 items-center justify-center rounded-full text-blue-600 hover:bg-background dark:text-blue-400"
        >
          <span className="size-2 rounded-full bg-current group-hover:hidden" />
          <Check className="hidden size-4 group-hover:block" />
        </button>
      )}
    </div>
  );
}

/* ---------- C: nav row and a full page, all our own markup ---------- */

function VariantC({ navCount, page }: { navCount: HTMLElement | null; page: HTMLElement | null }) {
  const { useFeedStore, feedClient } = useKnockFeed();
  const unread = useFeedStore((s) => s.metadata.unread_count);
  useEffect(() => void feedClient.fetch(), [feedClient]);
  return (
    <>
      {navCount &&
        unread > 0 &&
        createPortal(
          <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
            {unread > 99 ? "99+" : unread}
          </span>,
          navCount
        )}
      {page && createPortal(<FeedPage />, page)}
    </>
  );
}

function FeedPage() {
  const { useFeedStore, feedClient } = useKnockFeed();
  const { items, loading, pageInfo } = useFeedStore();
  // Opening the page reads everything, but what was new stays under "New" until you leave.
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  useEffect(() => {
    const unread = items.filter((i) => !i.read_at);
    if (unread.length === 0) return;
    setFresh((old) => new Set([...old, ...unread.map((i) => i.id)]));
    void feedClient.markAllAsRead();
  }, [items, feedClient]);

  const groups = [
    { title: "New", items: items.filter((i) => fresh.has(i.id) || !i.read_at) },
    { title: "Earlier", items: items.filter((i) => !fresh.has(i.id) && i.read_at) },
  ].filter((g) => g.items.length > 0);

  if (groups.length === 0) {
    return loading ? null : (
      <div className="rounded-lg border border-dashed py-20 text-center">
        <p className="font-medium">No notifications yet</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Post a question on a lesson, and we'll tell you here when someone replies.
        </p>
        <Link to="/courses" className="mt-4 inline-block text-sm font-medium underline underline-offset-4">
          Browse courses
        </Link>
      </div>
    );
  }
  return (
    <div className="space-y-8">
      {groups.map((group) => (
        <section key={group.title}>
          <h2 className="mb-2 text-sm font-medium text-muted-foreground">{group.title}</h2>
          <ul className="divide-y rounded-lg border bg-card">
            {group.items.map((item) => {
              const event = eventOf(item);
              const { actor, middle, subject, cta } = describe(event);
              return (
                <li key={item.id} className="flex items-center gap-4 px-4 py-4">
                  <UserAvatar name={actor ?? "Cadence"} avatarUrl={null} className="shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-muted-foreground">
                      {actor && <span className="font-medium text-foreground">{actor} </span>}
                      {middle}
                    </p>
                    <p className="truncate font-medium">{subject}</p>
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatRelativeTime(event.at)}</span>
                  <Link
                    to={event.url}
                    onClick={() => feedClient.markAsInteracted(item)}
                    className="w-32 shrink-0 rounded-md border px-3 py-1.5 text-center text-sm font-medium hover:bg-accent"
                  >
                    {cta}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {pageInfo.after && (
        <button onClick={() => feedClient.fetchNextPage()} className="text-sm underline">
          Show older
        </button>
      )}
      <a href="https://knock.app" className="block text-center text-xs text-muted-foreground">
        Powered by Knock
      </a>
    </div>
  );
}
