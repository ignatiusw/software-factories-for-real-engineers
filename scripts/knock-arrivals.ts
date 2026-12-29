import { randomInt, randomUUID } from "node:crypto";
import Knock, { NotFoundError } from "@knocklabs/node";
import { NotificationType, RefundStatus } from "~/db/schema";
import { commentPath } from "~/lib/comment-link";
import { createKnockGateway } from "~/lib/knock-gateway.server";
import { readKnockPrefix } from "~/lib/knock-prefix.server";
import { toKnockMessage } from "~/lib/knock-workflows.server";
import type { NotificationEvent } from "~/lib/notification-events";
import { readNotificationSettings } from "~/lib/notification-settings.server";

// Sends one of each type to Knock's Development environment through the real
// gateway, and looks for what arrives. Everything goes to a person made up for
// the run, so nothing reaches a real bell, and a new person has every email on
// and no open batch for these to join.

const LOOK_EVERY_MS = 2_000;
/** Development's waits are 30 seconds. The rest allows for Knock being slow. */
const GIVE_UP_AFTER_MS = 60_000;
/** For one look, or the clean-up. The gateway limits sends itself. */
const CALL_LIMIT_MS = 10_000;

type Place = "bell row" | "email";

type Check = {
  workflow: string;
  event: NotificationEvent;
  expected: Place[];
  /** Why Knock didn't accept it. Null if it did. */
  sendError: string | null;
  /** The status of what has arrived so far. */
  statuses: Partial<Record<Place, string>>;
};

// https://docs.knock.app/send-notifications/message-statuses
// "not_sent" means Sandbox mode, which Development has on, stopped Knock at the
// last step: handing the finished email to Resend.
const ARRIVED = ["not_sent", "sent", "delivered"];
const FAILED = ["undelivered", "bounced"];

/** One of each type. Adding a type without adding it here is a type error. */
function makeSamples(
  id: number
): Record<NotificationType, { event: NotificationEvent; expected: Place[] }> {
  const refund = {
    refundRequestId: id,
    studentName: "Knock Check",
    courseTitle: "Knock Check Course",
  };
  const comment = {
    commentId: id,
    threadId: id,
    courseId: id,
    authorName: "Knock Check",
    lessonTitle: "Knock Check Lesson",
    courseTitle: "Knock Check Course",
    quote: "Sent by npm run knock:check.",
    commentPath: commentPath({
      courseSlug: "knock-check",
      lessonId: id,
      commentId: id,
    }),
  };

  return {
    [NotificationType.NewQuestion]: {
      event: { type: NotificationType.NewQuestion, data: comment },
      expected: ["bell row", "email"],
    },
    [NotificationType.NewReply]: {
      event: { type: NotificationType.NewReply, data: comment },
      expected: ["bell row", "email"],
    },
    [NotificationType.RefundRequest]: {
      event: {
        type: NotificationType.RefundRequest,
        data: { ...refund, maxRefund: "$49.00" },
      },
      expected: ["bell row", "email"],
    },
    [NotificationType.RefundDecision]: {
      event: {
        type: NotificationType.RefundDecision,
        data: {
          ...refund,
          decision: RefundStatus.Approved,
          amountRefunded: "$49.00",
          declineReason: null,
          accessNote: "Your access to the course has now ended.",
        },
      },
      expected: ["bell row", "email"],
    },
    [NotificationType.SeatClaimed]: {
      event: {
        type: NotificationType.SeatClaimed,
        data: {
          teamPurchaseId: id,
          claimantName: "Knock Check",
          courseTitle: "Knock Check Course",
        },
      },
      expected: ["bell row"],
    },
    [NotificationType.RefundReceipt]: {
      event: {
        type: NotificationType.RefundReceipt,
        data: {
          ...refund,
          amountPaid: "$49.00",
          maxRefundNote: null,
          consequence: null,
        },
      },
      expected: ["email"],
    },
  };
}

const toErrorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Throws if notifications aren't set up, or might go to Production. */
function readDevelopmentSettings(env: Record<string, string | undefined>) {
  if (env.NODE_ENV === "production") {
    throw new Error(
      "This check never runs against Production. Unset NODE_ENV and use Development's keys."
    );
  }
  const settings = readNotificationSettings(env);
  if (!settings) {
    throw new Error(
      "There are no Knock keys. Add Development's to .env. See docs/knock.md."
    );
  }
  if (!settings.knock.secretKey.startsWith("sk_test_")) {
    throw new Error(
      "KNOCK_API_KEY doesn't look like one of Development's, so nothing was sent."
    );
  }
  return settings;
}

const hasArrived = ({ statuses }: Check, place: Place) =>
  ARRIVED.includes(statuses[place] ?? "");

const allArrived = (check: Check) =>
  check.sendError === null &&
  check.expected.every((place) => hasArrived(check, place));

/** Whether looking again could change the answer. */
const isWaiting = (check: Check) =>
  check.sendError === null &&
  !allArrived(check) &&
  !Object.values(check.statuses).some((status) => FAILED.includes(status));

function describeCheck(check: Check) {
  const details = check.sendError
    ? `Knock didn't accept it: ${check.sendError}`
    : check.expected
        .map((place) => {
          const status = check.statuses[place];
          if (!status) return `${place} not found`;
          if (status === "not_sent")
            return `${place} made, and Sandbox mode kept it from Resend`;
          return `${place} ${status}`;
        })
        .join("; ");
  return `${allArrived(check) ? "ARRIVED" : "MISSING"} ${check.workflow}: ${details}`;
}

/**
 * Whether one of each type arrived. Reports each through `log`. Throws, having
 * sent nothing, if it shouldn't run with these settings.
 */
export async function checkArrivals(
  env: Record<string, string | undefined>,
  log: (line: string) => void
): Promise<boolean> {
  const settings = readDevelopmentSettings(env);
  const prefix = readKnockPrefix(settings);
  const gateway = createKnockGateway(env);
  const knock = new Knock({ apiKey: settings.knock.secretKey, maxRetries: 0 });

  // Cadence's own IDs are never negative, so this is nobody's.
  const madeUpId = -randomInt(1, 2 ** 47);
  const knockUserId = `${prefix}${madeUpId}`;

  const checks = Object.values(makeSamples(madeUpId)).map(
    ({ event, expected }): Check => ({
      workflow: toKnockMessage(event, {
        idFor: String,
        urlFor: String,
        turnOffUrlFor: String,
      }).workflow,
      event,
      expected,
      sendError: null,
      statuses: {},
    })
  );

  /** Everything that has arrived is this run's, as the person is new. */
  async function look() {
    const messages = knock.users.listMessages(
      knockUserId,
      {},
      { signal: AbortSignal.timeout(CALL_LIMIT_MS) }
    );
    for await (const message of messages) {
      const check = checks.find(
        ({ workflow }) => workflow === message.source.key
      );
      const place =
        message.channel_id === settings.knock.feedChannelId
          ? "bell row"
          : "email";
      if (check) check.statuses[place] = message.status;
    }
  }

  log("Sending one of each type to Knock. This takes about a minute.");
  let lookError: string | null = null;
  try {
    await Promise.all(
      checks.map(async (check) => {
        try {
          await gateway.send({
            ...check.event,
            idempotencyKey: randomUUID(),
            // The gateway swaps the address for a test one.
            recipient: { id: madeUpId, email: "knock-check@example.com" },
          });
        } catch (error) {
          check.sendError = toErrorText(error);
        }
      })
    );

    const giveUpAt = Date.now() + GIVE_UP_AFTER_MS;
    while (checks.some(isWaiting) && Date.now() < giveUpAt) {
      await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
      try {
        await look();
        lookError = null;
      } catch (error) {
        // Knock adds a new person in the background, so may not know them yet.
        // Anything else may pass, so keep looking.
        lookError = error instanceof NotFoundError ? null : toErrorText(error);
      }
    }
  } finally {
    try {
      await knock.users.delete(knockUserId, {
        signal: AbortSignal.timeout(CALL_LIMIT_MS),
      });
    } catch (error) {
      if (!(error instanceof NotFoundError)) {
        log(
          `Couldn't delete the made-up person, ${knockUserId}, from Knock. They are in nobody's bell, but you can delete them under Users.`
        );
      }
    }
  }

  for (const check of checks) log(describeCheck(check));
  if (lookError) log(`The last look for them failed: ${lookError}`);
  return checks.every(allArrived);
}
