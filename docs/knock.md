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
| `APP_URL` | Cadence's public web address with no path, for links in emails. In development, `http://localhost:5173`. In production, it must start with `https://` |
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

The app also refuses to use a seeded database in production. To try a production build locally, set `NODE_ENV=development` for the server. It then follows the rules above for outside production, so an `http://localhost` address works too:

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
- Everything sent to a workflow can be read in the recipient's browser. Never include a link or ID that lets them act for someone else.
- In HTML and bell rows, only use the `_html` copy of text that people type.

### Adding a type of Notification

1. Add it to `NotificationType` in `app/db/schema.ts`, and add what it carries to `app/lib/notification-events.ts`.
2. Add a folder to `knock/workflows`, and its name to `WORKFLOWS` in `app/lib/knock-workflow-keys.ts`.
3. Add a file to `app/lib/knock-workflows` with what Knock is sent and what the server log shows. Add a case for each to `app/lib/knock-workflows.server.ts`.
4. Add a function to `app/lib/save-notifications.server.ts` that works out who to tell. Call it in the event's transaction, and call `sendDueNotificationsInBackground` afterwards.
5. Add examples to `app/test/notification-examples.ts`, and one to `makeSamples` in `scripts/knock-arrivals.ts`. Test its wording in a file next to its code.
6. If people can turn its email off:
   - Add it to `OPTIONAL_EMAIL_TYPES` and `emailTypesFor` in `app/lib/email-choices.ts`.
   - Add it to `toEmailChoices` in `app/lib/knock-gateway.server.ts`, and to `getEmailChoices` in `app/test/knock-gateway.ts`.
   - Add its wording to `app/components/email-choices-card.tsx` and `app/routes/turn-off-emails.$token.confirm.tsx`.
   - Put the turn-off link in its email, as `new-reply` does, and its label in `app/lib/knock-workflows.server.test.ts`.
7. Push it before running `npm run knock:check`, and promote it before deploying.

The type checker and the tests catch most steps left out, but not step 4.

## Before launch

- [ ] Fix sign-in ([#45](https://github.com/ignatiusw/software-factories-for-real-engineers/issues/45)). Until then, anyone can sign in as someone else and read their bell
- [ ] Run Cadence as one server that stays running. A timer in it sends and retries Notifications, and it keeps track of what it is sending in memory. A second server could send the same ones alongside, and one that sleeps sends nothing

## Before a release

Do this before each release, once `npm run knock:push` has put the release's workflows in Development.

- [ ] Run `npm run knock:check`, with Development's keys in `.env` and a seeded database. It sends one of each type, waits for them together, and fails if one doesn't arrive. It takes about a minute
- [ ] Look at the bell in Cadence, with some rows in it: in light mode, in dark mode, and in a narrow window. The check can't do this, and leaves no rows to look at. Post a Reply as another user to get one
- [ ] Open the turn-off link from a real email, and press your mail app's own Unsubscribe button:
  1. Outside production, set `EMAIL_TEST_ADDRESS` to your own inbox. Otherwise every email goes to Resend's test address
  2. Set `APP_URL` to an address that is on the internet
  3. Turn Sandbox mode off on the Resend channel
  4. Afterwards, turn Sandbox mode back **on** in Development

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

## If a bell token leaks

Replace the signing key on Knock's enhanced security page, set the new one as `KNOCK_SIGNING_KEY`, and restart the server. Don't wait for the token to expire: Knock still lists a person's Notifications for one that has.

## When an account is removed

Whoever removes someone's account also deletes that person in Knock, which keeps their email address and Notifications. Find them under Users by their Cadence user ID.
