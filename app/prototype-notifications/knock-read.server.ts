// PROTOTYPE, variant C: read Knock's feed in our loader and draw it with our own list.
import { knock, knockUserId } from "./knock-send.server";
import type { FeedData } from "./own-bell";

// The SDK's list type leaves out `meta`, which holds the unread count.
type RawFeed = {
  meta: { unread_count: number };
  entries: {
    id: string;
    data: { replier_name?: string; lesson_title?: string; url?: string } | null;
    inserted_at: string;
    read_at: string | null;
  }[];
};

export async function readKnockFeed(userId: number): Promise<FeedData> {
  const feed = await knock().get<RawFeed>(
    `/v1/users/${knockUserId(userId)}/feeds/${process.env.KNOCK_FEED_CHANNEL_ID}`,
    { query: { page_size: 20 } }
  );
  return {
    unread: feed.meta.unread_count,
    items: feed.entries.map((e) => ({
      id: e.id,
      text: `${e.data?.replier_name} replied in ${e.data?.lesson_title}`,
      url: e.data?.url ?? "/",
      createdAt: e.inserted_at,
      read: e.read_at !== null,
    })),
  };
}

export async function markKnockRead(userId: number, id: string | null) {
  // Re-read the feed so nobody can mark another person's items.
  const { items } = await readKnockFeed(userId);
  const ids = items.filter((i) => !i.read && (!id || i.id === id)).map((i) => i.id);
  if (ids.length > 0) await knock().messages.batch.markAsRead({ message_ids: ids });
}
