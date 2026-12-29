import Knock, { NotFoundError, signUserToken } from "@knocklabs/node";
import { z } from "zod";
import { NotificationType } from "~/db/schema";
import {
  OPTIONAL_EMAIL_TYPES,
  type EmailChoices,
  type OptionalEmailType,
} from "~/lib/email-choices";
import { readKnockPrefix } from "~/lib/knock-prefix.server";
import { WORKFLOWS, type WorkflowKey } from "~/lib/knock-workflow-keys";
import { toKnockMessage, toLogText } from "~/lib/knock-workflows.server";
import type { NotificationEvent } from "~/lib/notification-events";
import {
  readNotificationSettings,
  type NotificationSettings,
} from "~/lib/notification-settings.server";
import { TIME_LIMIT_MS, withTimeLimit } from "~/lib/time-limit";
import { createTurnOffLinks } from "~/lib/turn-off-links.server";

// ─── Knock gateway ───
// The only server code that talks to Knock. Tests swap `knockGateway` for the
// stand-in in ~/test/knock-gateway.

const FEED_TOKEN_SECONDS = 60 * 60;

/** Knock doesn't say how many rows one call may change. This many is safe. */
const ROWS_PER_CALL = 50;

/** The one Knock uses when it sends a notification. */
const PREFERENCE_SET = "default";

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
  workflow: WorkflowKey;
  /** What the workflow's data calls the ID, like "refund_request_id". */
  idName: string;
  /** Cadence's own ID, without the prefix. */
  id: number;
};

/** Which waiting emails to cancel. */
export type EmailCancellation = {
  workflow: WorkflowKey;
  /** Cadence's own ID that its cancellation key is made from. */
  id: number;
};

/**
 * One finished request to Knock. Knock refuses a retry that differs from the
 * first try, so it is saved as it is. Never log it: its links let whoever reads
 * them turn off the recipient's emails.
 */
const payloadSchema = z.object({
  // Any name, so that one saved before a workflow was renamed still parses.
  workflow: z.string(),
  body: z.object({
    recipients: z.array(z.object({ id: z.string(), email: z.string() })),
    data: z.record(z.unknown()),
    cancellation_key: z.string().optional(),
  }),
});

export interface KnockGateway {
  /**
   * What `send` would send Knock now, as JSON to save before the first try. Null
   * when there are no Knock keys.
   */
  prepare(notification: OutgoingNotification): unknown;
  /**
   * Sends what `prepare` gave, or prepares it now if there is nothing.
   * Resolves once the notification is accepted, and rejects if it isn't. Must
   * do one or the other in reasonable time: until it does, the notification
   * isn't tried again.
   */
  send(notification: OutgoingNotification, payload?: unknown): Promise<void>;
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
  /**
   * Which emails this person gets. All of them, if Knock has never seen them.
   * Doesn't check whether each type is one they could be sent.
   */
  getEmailChoices(userId: number): Promise<EmailChoices>;
  /** Turns one type of email on or off, and leaves the others alone. */
  setEmailChoice(
    userId: number,
    type: OptionalEmailType,
    on: boolean
  ): Promise<void>;
}

/** Turns what is saved for each workflow into choices. Not saved means on. */
function toEmailChoices(
  isOn: (workflow: WorkflowKey) => boolean | undefined
): EmailChoices {
  const choice = (type: OptionalEmailType) => isOn(WORKFLOWS[type]) ?? true;
  return {
    [NotificationType.NewReply]: choice(NotificationType.NewReply),
    [NotificationType.NewQuestion]: choice(NotificationType.NewQuestion),
    [NotificationType.RefundRequest]: choice(NotificationType.RefundRequest),
  };
}

const noKeysLinks = createTurnOffLinks(null);

/** Used when there are no Knock keys. Logging a notification accepts it. */
const logGateway: KnockGateway = {
  prepare() {
    return null;
  },
  async send(notification) {
    const { type, recipient } = notification;
    const optionalType = OPTIONAL_EMAIL_TYPES.find((one) => one === type);
    const turnOffLine = optionalType
      ? `\nTurn off these emails: ${noKeysLinks.pathFor(recipient.id, optionalType)}`
      : "";
    console.log(
      `[notification] type=${type} to=${recipient.email} ${toLogText(notification)}${turnOffLine}`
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
  async getEmailChoices() {
    return toEmailChoices(() => undefined);
  },
  async setEmailChoice(userId, type, on) {
    console.log(
      `[email choice] user=${userId} type=${type} on=${on}. Not saved, because there are no Knock keys.`
    );
  },
  async archiveRows() {},
  async cancelEmails() {},
};

/** Splits rows into as many as one call may change. */
function splitForCalls(rowIds: string[]) {
  const groups: string[][] = [];
  for (let start = 0; start < rowIds.length; start += ROWS_PER_CALL) {
    groups.push(rowIds.slice(start, start + ROWS_PER_CALL));
  }
  return groups;
}

function createRealGateway(settings: NotificationSettings): KnockGateway {
  const turnOffLinks = createTurnOffLinks(settings);
  /** Adds this database's prefix. Every ID sent to Knock needs it. */
  const idFor = (id: number) => `${readKnockPrefix(settings)}${id}`;
  const urlFor = (path: string) => new URL(path, settings.appUrl).href;
  const knock = new Knock({
    apiKey: settings.knock.secretKey,
    timeout: TIME_LIMIT_MS,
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

  function prepare({
    recipient,
    ...event
  }: OutgoingNotification): z.infer<typeof payloadSchema> {
    const { workflow, data, cancellationKey } = toKnockMessage(event, {
      idFor,
      urlFor,
      turnOffUrlFor: (type) => urlFor(turnOffLinks.pathFor(recipient.id, type)),
    });
    return {
      workflow,
      body: {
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
    };
  }

  return {
    prepare,

    async send(notification, payload) {
      // Stops a database copied from elsewhere from sending what it had saved.
      readKnockPrefix(settings);
      // A new one is parsed too, so that the first try and a retry are the same
      // down to the order of their fields.
      const { workflow, body } = payloadSchema.parse(
        payload ?? prepare(notification)
      );
      await withTimeLimit((signal) =>
        knock.workflows.trigger(workflow, body, {
          idempotencyKey: notification.idempotencyKey,
          signal,
        })
      );
    },

    async getFeedAccess(userId) {
      const knockUserId = idFor(userId);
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
      return withTimeLimit(async (signal) => {
        const rowIds: string[] = [];
        // Gets each further page as it is needed.
        const rows = knock.messages.list(
          {
            trigger_data: JSON.stringify({ [idName]: idFor(id) }),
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

    async getEmailChoices(userId) {
      const knockUserId = idFor(userId);
      try {
        const { workflows } = await withTimeLimit((signal) =>
          knock.users.getPreferences(
            knockUserId,
            PREFERENCE_SET,
            {},
            { signal }
          )
        );
        return toEmailChoices((workflow) => {
          const saved = workflows?.[workflow];
          if (typeof saved === "boolean") return saved;
          const email = saved?.channel_types?.email;
          return typeof email === "boolean" ? email : undefined;
        });
      } catch (error) {
        // Knock first hears of someone when they are sent something.
        if (error instanceof NotFoundError) {
          return toEmailChoices(() => undefined);
        }
        throw error;
      }
    },

    async setEmailChoice(userId, type, on) {
      const knockUserId = idFor(userId);

      await withTimeLimit(async (signal) => {
        const save = () =>
          knock.users.setPreferences(
            knockUserId,
            PREFERENCE_SET,
            {
              // Without this, Knock forgets every other choice.
              __persistence_strategy__: "merge",
              workflows: {
                // Only the email, so that the bell still gets a row.
                [WORKFLOWS[type]]: {
                  channel_types: { email: on },
                },
              },
            },
            { signal }
          );
        try {
          await save();
        } catch (error) {
          if (!(error instanceof NotFoundError)) throw error;
          // Knock has never seen them. `send` adds their address when needed.
          await knock.users.update(knockUserId, {}, { signal });
          await save();
        }
      });
    },

    async archiveRows(rowIds) {
      for (const ids of splitForCalls(rowIds)) await changeRows("archive", ids);
    },

    async cancelEmails({ workflow, id }) {
      await withTimeLimit((signal) =>
        knock.workflows.cancel(
          workflow,
          { cancellation_key: idFor(id) },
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
