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

function createRealGateway(settings: NotificationSettings): KnockGateway {
  const knock = new Knock({
    apiKey: settings.knock.secretKey,
    timeout: TIMEOUT_MS,
    // We save each notification and retry it ourselves.
    maxRetries: 0,
  });

  return {
    async send({ idempotencyKey, recipient, ...event }) {
      const prefix = readKnockPrefix(settings);
      const idFor = (id: number) => `${prefix}${id}`;
      const { workflow, data } = toKnockMessage(event, {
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
