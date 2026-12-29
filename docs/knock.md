# Knock

Knock stores each person's Notifications for the bell, and sends emails through Resend.

## Settings

Set these in `.env` in development, and in the server's environment in production. Never commit a value or put one in an issue.

| Name | What it is |
| --- | --- |
| `KNOCK_API_KEY` | Knock's secret key |
| `KNOCK_PUBLIC_API_KEY` | Knock's public key |
| `KNOCK_FEED_CHANNEL_ID` | The ID of the in-app feed channel |
| `KNOCK_SIGNING_KEY` | The private key from Knock's enhanced security page: PEM, or PEM as base64 |
| `EMAIL_FROM_ADDRESS` | The sender's address, without a name. Emails always say "Cadence". Resend must have verified its domain |
| `EMAIL_REPLY_TO` | An inbox that a person reads, without a name |
| `APP_URL` | Cadence's public web address with no path, for links in emails. In development, `http://localhost:5173` |
| `TURN_OFF_LINK_SECRET` | Signs the links that turn emails off. At least 32 characters: `openssl rand -hex 32`. Changing it breaks the links in emails already sent, so only do that if it leaks: whoever has it can turn off anyone's emails |
| `EMAIL_TEST_ADDRESS` | Optional, and ignored in production. Where every email goes instead of Resend's test address |
| `KNOCK_SERVICE_TOKEN` | Only for the push and promote commands. The app doesn't use it |

| Knock keys (the first four) | What happens |
| --- | --- |
| None | The app works, Notifications go to the server log, and the bell says it isn't set up. Email switches in Settings are logged, not saved. The log also has the links that turn emails off, so that you can try the page |
| Any | Every setting is needed except the last two. If one is missing, the app doesn't start and says which |
| Production | The same, but having no Knock keys isn't allowed either |

"Production" means `NODE_ENV=production`, which `npm run start` sets by default. Outside production:

- Every email address is replaced before it reaches Knock.
- Every ID sent to Knock starts with a random prefix, so that developers sharing Development don't see each other's rows. `npm run db:seed` makes a new one. The app doesn't start with Knock keys and a database that has none.

The app also refuses to use a seeded database in production. To try a production build locally:

```bash
npm run build
NODE_ENV=development node --env-file=.env node_modules/.bin/react-router-serve ./build/server/index.js
```

The bell gets a new token shortly before its hour is up, but not under `npm run dev`, where React's Strict Mode stops Knock's timer. Use a production build to check that.

## Workflows and the email layout

They live in `knock/` and are changed there, not in Knock's dashboard. A person runs these:

| Command | What it does |
| --- | --- |
| `npm run knock:push` | Pushes `knock/` to Development and commits it there |
| `npm run knock:promote` | Promotes what is in `knock/` from Development to Production, after asking. Add `-- --dry-run` to see the requests first |

- Promote **before** deploying code that needs the change.
- Pushing also rewrites the files in `knock/` as Knock stores them. Check the diff before committing.
- A new type of Notification needs a folder in `knock/workflows`, a file in `app/lib/knock-workflows`, and examples in `app/test/notification-examples.ts`. The tests check that they match.
- Everything sent to a workflow can be read in the recipient's browser. Never include a link or ID that lets them act for someone else.
- In HTML and bell rows, only use the `_html` copy of text that people type.

## Before a release

Do this before each release, once `npm run knock:push` has put the release's workflows in Development.

- [ ] Run `npm run knock:check`, with Development's keys in `.env` and a seeded database. It sends one of each type, waits for them together, and fails if one doesn't arrive. It takes about a minute
- [ ] Look at the bell in Cadence, with some rows in it: in light mode, in dark mode, and in a narrow window. The check can't do this, and leaves no rows to look at. Post a Reply as another user to get one
- [ ] Open the turn-off link from a real email, and press your mail app's own Unsubscribe button. Both need an `APP_URL` that is on the internet, and Sandbox mode off

The check sends to a person made up for that run, then deletes them from Knock. Sandbox mode stops Knock from handing emails to Resend, so an email counts as arrived once Knock has made it. The check doesn't show that Resend delivers.

## Set by hand in each environment

Promoting doesn't copy any of these. Do them for Development and again for Production.

- [ ] An in-app feed channel with the key `in-app-feed`. If its key is different, change `channel_key` in the workflow files
- [ ] A Resend email channel with the key `resend`
- [ ] Sandbox mode on the Resend channel: **on** in Development, **off** in Production
- [ ] Enhanced security on, with a signing key generated
- [ ] That environment's settings from the table above
- [ ] The wait variables. If one is missing, emails and Seat rows go out at once, ungrouped

  | Variable | Default | Development |
  | --- | --- | --- |
  | `comment_email_wait` | 10 minutes | 30 seconds |
  | `seat_claim_wait` | 1 hour | 30 seconds |

- [ ] Every workflow switched to Active, once pushed or promoted
- [ ] Resend's webhook connected to Knock, so that Knock shows bounced emails

Once for the account:

- [ ] A service token that can manage workflows and email layouts, and can commit and promote. It expires
- [ ] The sender's domain verified with Resend. Until then, Resend only delivers to the account's own address

## When an account is removed

Whoever removes someone's account also deletes that person in Knock, which keeps their email address and Notifications. Find them under Users by their Cadence user ID.
