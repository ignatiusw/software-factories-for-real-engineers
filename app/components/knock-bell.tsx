import { useEffect, useRef, useState } from "react";
import {
  FilterStatus,
  KnockFeedProvider,
  KnockProvider,
  NotificationFeedHeader,
  NotificationFeedPopover,
  useKnockFeed,
  type NotificationFeedPopoverProps,
} from "@knocklabs/react";
import "@knocklabs/react/dist/index.css";
import "./knock-bell.css";
import { useNavigate } from "react-router";
import { BellButton, COULD_NOT_LOAD } from "~/components/bell-button";
import { failSlowLoads } from "~/lib/feed-timeout";
import type { FeedAccess } from "~/lib/knock-gateway.server";

// Only import this file with `import()`. It holds all of Knock's React package,
// which calls Knock as it renders, so it must never render on the server.

const REFRESH_BEFORE_EXPIRY_MS = 5 * 60_000;

export type KnockBellProps = {
  access: FeedAccess;
  /** Must stay the same between renders. */
  getNewToken: () => Promise<string | undefined>;
};

type FeedItem = Parameters<
  NonNullable<NotificationFeedPopoverProps["onNotificationClick"]>
>[0];

export function KnockBell({ access, getNewToken }: KnockBellProps) {
  const isDark = useIsDark();

  return (
    <KnockProvider
      apiKey={access.publicKey}
      user={{ id: access.knockUserId }}
      userToken={access.token}
      onUserTokenExpiring={getNewToken}
      timeBeforeExpirationInMs={REFRESH_BEFORE_EXPIRY_MS}
      // The server tells Knock about people when it sends to them.
      identificationStrategy="skip"
    >
      <KnockFeedProvider
        feedId={access.feedChannelId}
        colorMode={isDark ? "dark" : "light"}
      >
        <BellAndList />
      </KnockFeedProvider>
    </KnockProvider>
  );
}

function BellAndList() {
  const [isOpen, setIsOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const filter = useRef(FilterStatus.All);
  const navigate = useNavigate();
  const { feedClient, useFeedStore } = useKnockFeed();
  const failed = useFeedStore((feed) => feed.networkStatus === "error");
  const unseenCount = useFeedStore((feed) => feed.metadata.unseen_count);

  useEffect(() => failSlowLoads(feedClient.store), [feedClient]);

  function toggle() {
    // Nothing else tries again after a failure.
    if (!isOpen && failed) void feedClient.fetch({ status: filter.current });
    setIsOpen(!isOpen);
  }

  function openItem(item: FeedItem) {
    setIsOpen(false);
    // Knock has just recorded a click, which its API doesn't count as reading.
    // Its own copy of the row is already read, so the count drops only once.
    const clicked = feedClient
      .getState()
      .items.find(({ id }) => id === item.id);
    if (clicked) void feedClient.markAsRead(clicked);

    const path = pathOf(item);
    if (path) void navigate(path);
  }

  return (
    <>
      <BellButton
        ref={button}
        aria-expanded={isOpen}
        newCount={failed || isOpen ? 0 : unseenCount}
        onClick={toggle}
      />
      <NotificationFeedPopover
        buttonRef={button}
        isVisible={isOpen}
        onOpen={markLoadedAsSeen}
        onClose={() => setIsOpen(false)}
        placement="bottom-start"
        onNotificationClick={openItem}
        renderHeader={({ setFilterStatus, ...header }) => (
          <>
            <NotificationFeedHeader
              {...header}
              setFilterStatus={(status) => {
                filter.current =
                  typeof status === "function"
                    ? status(header.filterStatus)
                    : status;
                setFilterStatus(status);
              }}
            />
            {failed && (
              <p role="alert" className="px-4 py-3 text-sm">
                {COULD_NOT_LOAD}
              </p>
            )}
          </>
        )}
        // After a failure, any rows left are out of date.
        renderItem={failed ? () => null : undefined}
        EmptyComponent={failed ? <></> : undefined}
      />
    </>
  );
}

/**
 * Knock's default, except that it waits for the rows, so that nothing is marked
 * as seen while the list says it couldn't load. Runs again on every change.
 */
const markLoadedAsSeen: NonNullable<NotificationFeedPopoverProps["onOpen"]> = ({
  store,
  feedClient,
}) => {
  if (store.networkStatus === "ready" && store.metadata.unseen_count > 0) {
    void feedClient.markAllAsSeen();
  }
};

/**
 * Where a row leads. Links carry Cadence's public address because emails need
 * it. Only the path is used, so a row can't lead out of Cadence.
 */
function pathOf(item: FeedItem) {
  const block = item.blocks.find(({ name }) => name === "action_url");
  if (!block || !("rendered" in block)) return null;
  try {
    const url = new URL(block.rendered, window.location.origin);
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

/** Follows Cadence's theme switches, which only change a class on the page. */
function useIsDark() {
  const [isDark, setIsDark] = useState(hasDarkClass);

  useEffect(() => {
    const observer = new MutationObserver(() => setIsDark(hasDarkClass()));
    observer.observe(document.documentElement, { attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  return isDark;
}

const hasDarkClass = () => document.documentElement.classList.contains("dark");
