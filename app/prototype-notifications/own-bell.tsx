// PROTOTYPE, variants A and C: our own bell and list. It arrives rendered with the page.
import { Bell } from "lucide-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import { Link, useFetcher } from "react-router";
import { cn, formatRelativeTime } from "~/lib/utils";

export type FeedData = {
  unread: number;
  items: { id: string; text: string; url: string; createdAt: string; read: boolean }[];
};

export function OwnBell({ feed, variant }: { feed: FeedData; variant: string }) {
  const [open, setOpen] = useState(false);
  const fetcher = useFetcher();
  const markRead = (id: string) =>
    fetcher.submit({ id, variant }, { method: "post", action: "/api/prototype-notifications" });

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={`Notifications, ${feed.unread} unread`}
        className="relative rounded-md p-2 text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
      >
        <Bell className="size-4" />
        {feed.unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
            {feed.unread > 99 ? "99+" : feed.unread}
          </span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={8}
          className="z-50 w-80 rounded-lg border bg-popover text-popover-foreground shadow-lg"
        >
          <div className="flex items-center justify-between border-b px-4 py-3">
            <span className="text-sm font-semibold">Notifications</span>
            {feed.unread > 0 && (
              <button
                onClick={() => markRead("")}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                Mark all as read
              </button>
            )}
          </div>
          {feed.items.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">
              Nothing yet. Replies to your comments show up here.
            </p>
          ) : (
            <ul className="max-h-96 divide-y overflow-y-auto">
              {feed.items.map((item) => (
                <li key={item.id}>
                  <Link
                    to={item.url}
                    onClick={() => {
                      setOpen(false);
                      if (!item.read) markRead(item.id);
                    }}
                    className="flex gap-3 px-4 py-3 hover:bg-accent"
                  >
                    <span
                      className={cn(
                        "mt-1.5 size-2 shrink-0 rounded-full",
                        !item.read && "bg-primary"
                      )}
                    />
                    <span className="min-w-0">
                      <span className={cn("block text-sm", !item.read && "font-medium")}>
                        {item.text}
                      </span>
                      <span className="text-xs text-muted-foreground" suppressHydrationWarning>
                        {formatRelativeTime(item.createdAt)}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
