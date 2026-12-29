import { z } from "zod";

// ─── Notification settings ───
// Every setting notifications need, read and checked together so that a mistake
// stops the app from starting. docs/knock.md lists them. vite.config.ts imports
// this file, so it can't use "~/".

type Environment = Record<string, string | undefined>;

const KNOCK_KEYS = [
  "KNOCK_API_KEY",
  "KNOCK_PUBLIC_API_KEY",
  "KNOCK_FEED_CHANNEL_ID",
  "KNOCK_SIGNING_KEY",
];

/** Never bounces and reaches nobody. */
const RESEND_TEST_ADDRESS = "delivered@resend.dev";

const required = z.string({ required_error: "is missing" });
const email = (schema: z.ZodString) =>
  schema.email("must be an email address, with no name");

// Error messages must never include the value. It may be a secret.
const settingsSchema = z.object({
  KNOCK_API_KEY: required,
  KNOCK_PUBLIC_API_KEY: required,
  KNOCK_FEED_CHANNEL_ID: required,
  // The two forms that Knock's signUserToken accepts. The second is "-----BEGIN"
  // in base64.
  KNOCK_SIGNING_KEY: required.regex(
    /^(-----BEGIN|LS0tLS1CRUdJTi)/,
    "must be a PEM private key, or one encoded as base64"
  ),
  EMAIL_FROM_ADDRESS: email(required),
  EMAIL_REPLY_TO: email(required),
  APP_URL: required.regex(
    /^https?:\/\/[^/?#\s]+\/?$/,
    "must be a web address with no path, like https://example.com"
  ),
  TURN_OFF_LINK_SECRET: required.min(32, "must be at least 32 characters"),
  EMAIL_TEST_ADDRESS: email(z.string()).optional(),
});

/** Emails with real people's links in them must not lead to http://. */
const productionSchema = settingsSchema.extend({
  APP_URL: settingsSchema.shape.APP_URL.regex(
    /^https:/,
    "must start with https:// in production"
  ),
});

export type NotificationSettings = {
  isProduction: boolean;
  knock: {
    secretKey: string;
    /** Safe to show in the browser, like the feed channel's ID. */
    publicKey: string;
    feedChannelId: string;
    signingKey: string;
  };
  /** Cadence's public web address, for links in emails. */
  appUrl: string;
  fromAddress: string;
  replyToAddress: string;
  turnOffLinkSecret: string;
  /** Where every email goes instead. Null in production. */
  sendAllEmailTo: string | null;
};

/**
 * Null when notifications aren't set up, which only works outside production.
 * Throws an error naming whatever is missing or wrong.
 */
export function readNotificationSettings(
  env: Environment
): NotificationSettings | null {
  const isProduction = env.NODE_ENV === "production";
  // A blank line in .env counts as missing.
  const filledIn = Object.fromEntries(
    Object.keys(settingsSchema.shape).map((name) => [
      name,
      env[name]?.trim() || undefined,
    ])
  );

  if (!isProduction && !KNOCK_KEYS.some((name) => filledIn[name])) return null;

  const parsed = (isProduction ? productionSchema : settingsSchema).safeParse(
    filledIn
  );
  if (!parsed.success) {
    throw new Error(
      [
        "Cadence can't start, because its notification settings are incomplete:",
        ...parsed.error.issues.map(
          (issue) => `  - ${issue.path.join(".")} ${issue.message}`
        ),
        isProduction
          ? "Production needs all of them. docs/knock.md explains each one."
          : "Add them to .env, or take out every KNOCK_ key to run without Knock. docs/knock.md explains each one.",
      ].join("\n")
    );
  }

  const settings = parsed.data;
  return {
    isProduction,
    knock: {
      secretKey: settings.KNOCK_API_KEY,
      publicKey: settings.KNOCK_PUBLIC_API_KEY,
      feedChannelId: settings.KNOCK_FEED_CHANNEL_ID,
      signingKey: settings.KNOCK_SIGNING_KEY,
    },
    appUrl: settings.APP_URL,
    fromAddress: settings.EMAIL_FROM_ADDRESS,
    replyToAddress: settings.EMAIL_REPLY_TO,
    turnOffLinkSecret: settings.TURN_OFF_LINK_SECRET,
    sendAllEmailTo: isProduction
      ? null
      : (settings.EMAIL_TEST_ADDRESS ?? RESEND_TEST_ADDRESS),
  };
}
