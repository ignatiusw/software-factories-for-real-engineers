import Knock, { signUserToken } from "@knocklabs/node";
import { readKnockPrefix } from "~/lib/knock-prefix.server";
import { toKnockMessage, toLogText } from "~/lib/knock-workflows.server";
import type { NotificationEvent } from "~/lib/notification-events";
import {
  readNotificationSettings,
  type NotificationSettings,
} from "~/lib/notification-settings.server";

// ─── Knock gateway ───
// The only server code that talks to Knock. Tests swap `knockGateway` for the
// stand-in in ~/test/knock-gateway.

const TIMEOUT_MS = 10_000;
const FEED_TOKEN_SECONDS = 60 * 60;

/** Knock doesn't say how many rows one call may change. This many is safe. */
const ROWS_PER_CALL = 50;

export type OutgoingNotification = NotificationEvent & {
  /** The same on every try, so Knock can ignore repeats. */
  idempotencyKey: string;
  recipient: { id: number; email: string };
};

/** What the bell needs to show one person's feed. All of it is sent to them. */
export type FeedAccess = {
  /** Their ID in Knock, with this database's prefix. */
  knockUserId: string;
  /** Lets them read that feed, and no other, for an hour. */
  token: string;
  publicKey: string;
  feedChannelId: string;
};

/** Which bell rows to find: those whose event data has this ID. */
export type RowSearch = {
  /** The name of its folder in knock/workflows. */
  workflow: string;
  /** What the workflow's data calls the ID, like "refund_request_id". */
  idName: string;
  /** Cadence's own ID, without the prefix. */
  id: number;
};

/** Which waiting emails to cancel. */
export type EmailCancellation = {
  /** The name of its folder in knock/workflows. */
  workflow: string;
  /** Cadence's own ID that its cancellation key is made from. */
  id: number;
};

export interface KnockGateway {
  /**
   * Resolves once the notification is accepted, and rejects if it isn't. Must
   * do one or the other in reasonable time: until it does, the notification
   * isn't tried again.
   */
  send(notification: OutgoingNotification): Promise<void>;
  /**
   * Null when there are no Knock keys. Signs the token here, without calling
   * Knock, so only ask for the person who is signed in.
   */
  getFeedAccess(userId: number): Promise<FeedAccess | null>;
  /**
   * Finds everyone's bell rows about something, and gives their IDs in Knock.
   * Knock can't find rows that are more than 30 days old.
   */
  findRows(search: RowSearch): Promise<string[]>;
  /** Marks rows as seen and as read. They stay in the bell. */
  markRowsAsRead(rowIds: string[]): Promise<void>;
  /** Takes rows out of the bell. */
  archiveRows(rowIds: string[]): Promise<void>;
  /**
   * Takes something out of everyone's emails that are still waiting to go. Does
   * nothing to an email already sent, or to bell rows.
   */
  cancelEmails(cancellation: EmailCancellation): Promise<void>;
}

/** Used when there are no Knock keys. Logging a notification accepts it. */
const logGateway: KnockGateway = {
  async send(notification) {
    console.log(
      `[notification] type=${notification.type} to=${notification.recipient.email} ${toLogText(notification)}`
    );
  },
  async getFeedAccess() {
    return null;
  },
  // Without Knock there are no rows.
  async findRows() {
    return [];
  },
  async markRowsAsRead() {},
  async archiveRows() {},
  async cancelEmails() {},
};

/**
 * Runs one call to Knock with a limit on the whole of it. The SDK's own timeout
 * stops counting when the answer starts to arrive, so it can still hang.
 */
async function withTimeLimit<Result>(
  call: (signal: AbortSignal) => Promise<Result>
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await call(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/** Splits rows into as many as one call may change. */
function splitForCalls(rowIds: string[]) {
  const groups: string[][] = [];
  for (let start = 0; start < rowIds.length; start += ROWS_PER_CALL) {
    groups.push(rowIds.slice(start, start + ROWS_PER_CALL));
  }
  return groups;
}

function createRealGateway(settings: NotificationSettings): KnockGateway {
  const knock = new Knock({
    apiKey: settings.knock.secretKey,
    timeout: TIMEOUT_MS,
    // We save each notification and retry it ourselves.
    maxRetries: 0,
  });

  /**
   * Makes one change to some rows. Knock changes a row once a second at most,
   * and only a header says that it skipped one.
   */
  async function changeRows(
    change: "markAsSeen" | "markAsRead" | "archive",
    ids: string[]
  ) {
    const { response } = await withTimeLimit((signal) =>
      knock.messages.batch[change](
        { message_ids: ids },
        { signal }
      ).withResponse()
    );
    const skipped = response.headers.get("x-ratelimited-message_ids");
    if (skipped) throw new Error(`Knock skipped ${change} for rows ${skipped}`);
  }

  return {
    async send({ idempotencyKey, recipient, ...event }) {
      const prefix = readKnockPrefix(settings);
      const idFor = (id: number) => `${prefix}${id}`;
      const { workflow, data, cancellationKey } = toKnockMessage(event, {
        idFor,
        urlFor: (path) => new URL(path, settings.appUrl).href,
      });

      await withTimeLimit((signal) =>
        knock.workflows.trigger(
          workflow,
          {
            recipients: [
              {
                id: idFor(recipient.id),
                email: settings.sendAllEmailTo ?? recipient.email,
              },
            ],
            data: {
              ...data,
              from_address: settings.fromAddress,
              reply_to_address: settings.replyToAddress,
            },
            cancellation_key: cancellationKey,
          },
          { idempotencyKey, signal }
        )
      );
    },

    async getFeedAccess(userId) {
      const knockUserId = `${readKnockPrefix(settings)}${userId}`;
      return {
        knockUserId,
        token: await signUserToken(knockUserId, {
          signingKey: settings.knock.signingKey,
          expiresInSeconds: FEED_TOKEN_SECONDS,
        }),
        publicKey: settings.knock.publicKey,
        feedChannelId: settings.knock.feedChannelId,
      };
    },

    async findRows({ workflow, idName, id }) {
      const prefix = readKnockPrefix(settings);

      return withTimeLimit(async (signal) => {
        const rowIds: string[] = [];
        // Gets each further page as it is needed.
        const rows = knock.messages.list(
          {
            trigger_data: JSON.stringify({ [idName]: `${prefix}${id}` }),
            source: workflow,
            channel_id: settings.knock.feedChannelId,
          },
          { signal }
        );
        for await (const row of rows) rowIds.push(row.id);
        return rowIds;
      });
    },

    async markRowsAsRead(rowIds) {
      for (const ids of splitForCalls(rowIds)) {
        await changeRows("markAsSeen", ids);
        await changeRows("markAsRead", ids);
      }
    },

    async archiveRows(rowIds) {
      for (const ids of splitForCalls(rowIds)) await changeRows("archive", ids);
    },

    async cancelEmails({ workflow, id }) {
      const cancellationKey = `${readKnockPrefix(settings)}${id}`;
      await withTimeLimit((signal) =>
        knock.workflows.cancel(
          workflow,
          { cancellation_key: cancellationKey },
          { signal }
        )
      );
    },
  };
}

type Environment = Parameters<typeof readNotificationSettings>[0];

/** Throws if the settings are incomplete. */
export function createKnockGateway(env: Environment): KnockGateway {
  const settings = readNotificationSettings(env);
  return settings ? createRealGateway(settings) : logGateway;
}

/** Call as the server starts. Throws if it couldn't send notifications. */
export function checkKnockSetup(env: Environment) {
  const settings = readNotificationSettings(env);
  if (settings) readKnockPrefix(settings);
}

export const knockGateway = createKnockGateway(process.env);
