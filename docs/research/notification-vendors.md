# Which vendors fit in-app and email Notifications?

Research for [issue #7](https://github.com/ignatiusw/software-factories-for-real-engineers/issues/7). Checked on 2026-12-28. This narrows the field; it does not make the final choice.

Claims link to the vendor's own docs, pricing page or source. Package versions come from the npm registry. Lines marked **Inference** are reasoning, not something a source states. No accounts were created and no SDK was run.

## Short answer

Three candidates are strongest, in no order:

- **Our own in-app list plus Resend for email.** One vendor, least personal data shared, full control of the look. We build the list, the preferences and the unsubscribe handling.
- **Knock plus an email provider.** The most complete free tier for a hosted feed. The next plan is $250 a month.
- **Courier plus an email provider.** A similar hosted feed with pay-as-you-go pricing and the longest retries. EU storage needs a paid plan.

Three facts matter most to the choice:

1. **Knock, Novu and Courier do not replace an email provider.** Each sends real email through an account you hold elsewhere, such as Resend or Postmark ([Knock](https://docs.knock.app/integrations/email/overview), [Novu](https://docs.novu.co/platform/integrations/email), [Courier](https://www.courier.com/docs/guides/keep-your-email-provider.md)). Choosing one means two vendors, and the email provider's limits still apply.
2. **Free email limits are easy to hit in one go.** Resend's free plan allows 100 emails a day, counted per recipient, and does not queue or retry what it refuses ([quotas](https://resend.com/docs/knowledge-base/account-quotas-and-limits.md)). **Inference:** one "new lesson" email to a course with more than 100 students would fail partway on the free plan.
3. **Cadence renders on the server, and hosted feeds load in the browser.** Knock says to render its feed only in the browser ([docs](https://docs.knock.app/in-app-ui/react/feed.md)). Our own list would load with the page like any other data.

## All-in-one platforms

### Comparison

| | Knock | Courier | Novu Cloud |
| --- | --- | --- | --- |
| In-app feed | Yes | Yes | Yes |
| Email | Needs a provider | Needs a provider | Needs a provider |
| Web push | Through [FCM](https://docs.knock.app/tutorials/sending-web-push-notifications-with-fcm.md) | Through [push providers](https://www.courier.com/docs/integrations/overview.md) | Through [push providers](https://docs.novu.co/platform/integrations/push.md) |
| Free each month | [10,000 messages](https://knock.app/pricing) | [10,000 sends](https://www.courier.com/docs/workspaces/billing.md) | [10,000 workflow runs](https://novu.co/pricing) |
| One Notification, in-app and email, uses | [2 messages](https://docs.knock.app/manage-your-account/knock-plans.md) | [1 send](https://www.courier.com/docs/workspaces/billing.md), if both use one template | 1 run ([a run is one workflow for one person](https://docs.novu.co/platform/account/billing)) |
| Next step up | [$250/month](https://knock.app/pricing) for 50,000, then $0.005 each | [$0.005 per send](https://www.courier.com/docs/workspaces/billing.md), including the first 10,000 | [$30/month](https://novu.co/pricing) for 30,000, then $1.20 per 1,000 |
| Main free-tier catch | [Knock branding](https://knock.app/pricing) | [No EU storage](https://www.courier.com/docs/security/data-residency.md) | [5 workflows](https://docs.novu.co/platform/developer/limits.md) and Novu branding |
| How long the feed is kept | [No limit](https://docs.knock.app/manage-your-account/data-retention.md) | [1 year](https://www.courier.com/docs/in-app/how-the-inbox-behaves.md) | [30 days free, 90 days on Pro](https://docs.novu.co/platform/developer/limits.md) |
| Retries a failed email send | [Up to 8 times in 30 minutes](https://docs.knock.app/send-notifications/delivering-notifications.md) | [For about 24 hours](https://www.courier.com/docs/send/routing#timeouts) | [No, one attempt](https://docs.novu.co/platform/developer/delivery-retries.md) |
| Storage | [US or EU, any plan](https://docs.knock.app/manage-your-account/data-residency.md) | [US; EU on paid plans](https://www.courier.com/docs/security/data-residency.md) | [US or EU, any plan](https://docs.novu.co/platform/additional-resources/security.md) |
| Environments | [Development and production, more can be added](https://docs.knock.app/concepts/environments) | [Test and Production, up to 20](https://www.courier.com/docs/workspaces/environments) | [Development and Production; more on Team](https://docs.novu.co/platform/developer/environments.md) |

Usage in non-production environments counts towards the allowance on [Knock](https://docs.knock.app/manage-your-account/knock-plans.md) and [Courier](https://www.courier.com/docs/workspaces/billing.md). Courier also counts sends blocked by a person's preferences. Knock does not count [messages that bounce or fail](https://knock.app/pricing). Courier's pricing page lists custom environments under [Enterprise](https://www.courier.com/pricing), which its environments page does not mention.

### SDKs and React

| | Server package | React package | React versions accepted |
| --- | --- | --- | --- |
| Knock | [`@knocklabs/node`](https://registry.npmjs.org/@knocklabs/node) 1.46.0 | [`@knocklabs/react`](https://registry.npmjs.org/@knocklabs/react) 0.15.1 | 17, 18, 19 |
| Courier | [`@trycourier/courier`](https://registry.npmjs.org/@trycourier/courier) 10.6.3 | [`@trycourier/courier-react`](https://registry.npmjs.org/@trycourier/courier-react) 9.3.13 | 18 and later |
| Novu | [`@novu/api`](https://registry.npmjs.org/@novu/api) 3.22.0 | [`@novu/react`](https://registry.npmjs.org/@novu/react) 3.22.0 | 18, 19 |

All six packages were published between November and December 2026. Cadence uses React 19 and React Router 8 with server rendering.

**Server rendering:**

- **Knock:** render the feed only in the browser, because its provider calls the API and starts timers while rendering ([docs](https://docs.knock.app/in-app-ui/react/feed.md)). A pull request to load the feed on the server was [closed without merging](https://github.com/knocklabs/javascript/pull/1007).
- **Courier:** says its package is safe to import on the server and that the inbox itself hydrates in the browser. The guide is for [Next.js](https://www.courier.com/docs/guides/add-an-inbox-to-nextjs.md), not React Router.
- **Novu:** its examples describe the Inbox as [client-side only](https://docs.novu.co/.mintlify/skills/inbox-integration/references/nextjs-inbox-examples). A fix for a crash when it is built during server rendering is [still open](https://github.com/novuhq/novu/pull/12311).

**Inference:** Knock's feed is also a [plain API endpoint](https://docs.knock.app/api-reference/users/feeds/list_items), so a React Router loader could fetch it and render our own list without Knock's React package. That suits "fresh on page load", but adds a call to Knock while each page loads.

### Control over the look

All three offer a ready-made bell and list, plus hooks for building our own.

- **Knock:** CSS variables, replaceable CSS and a custom item renderer ([styling](https://docs.knock.app/in-app-ui/feeds/styling.md)), or [hooks](https://docs.knock.app/in-app-ui/react/headless/feed.md).
- **Courier:** light and dark themes ([theming](https://www.courier.com/docs/in-app/customize-the-inbox.md)), replaceable parts, or a fully custom list ([custom inbox](https://www.courier.com/docs/in-app/build-a-custom-inbox.md)).
- **Novu:** style overrides and composable parts ([overview](https://docs.novu.co/platform/inbox/overview)), or [hooks](https://docs.novu.co/platform/inbox/headless-mode.md).

### What we would still operate

- **User data.** Knock can create or update a person [as part of a send](https://docs.knock.app/concepts/users), and so can [Novu](https://docs.novu.co/platform/concepts/subscribers.md). Courier needs [a profile created first, or contact details passed with the send](https://www.courier.com/docs/recipients/overview).
- **A sign-in token route.** The browser needs a signed token for the current user: [Knock](https://docs.knock.app/in-app-ui/security-and-authentication.md), [Courier](https://www.courier.com/docs/in-app/authenticate-users.md), [Novu](https://docs.novu.co/platform/inbox/prepare-for-production.md). Knock's is optional but recommended for production.
- **Templates or workflows** in the vendor's dashboard, promoted between environments.
- **An email provider account** and a verified sending domain.
- **Preferences** are stored and applied by the vendor: [Knock](https://docs.knock.app/preferences/overview.md), [Courier](https://www.courier.com/docs/in-app/add-a-preference-center.md), [Novu](https://docs.novu.co/platform/concepts/preferences.md). We would still connect them to Settings.
- **Failed sends.** With Novu, a brief provider outage means [permanently undelivered email](https://docs.novu.co/platform/developer/delivery-retries.md) unless we listen for its failure webhook.

### Personal data

Knock requires only a user ID, plus an email address for the email channel; name is optional. It [stores every person it notifies](https://docs.knock.app/concepts/users). Novu requires only a [subscriber ID](https://docs.novu.co/platform/concepts/subscribers.md). Courier addresses email by the [email field on a profile](https://www.courier.com/docs/guides/send-your-first-email.md).

**Inference:** Cadence could send its internal user ID and email address and leave out role, bio and avatar. Notification text is also personal data: a comment excerpt or student name in a message is stored by the vendor.

### Local development

- **Knock:** a built-in test sender, [100 emails a month, account members only](https://docs.knock.app/integrations/email/knock-test.md), and a sandbox mode that sends nothing.
- **Courier:** a test sender that reaches [workspace teammates only](https://www.courier.com/docs/guides/send-your-first-email.md).
- **Novu:** a demo sender, [300 a month, to your own account address only](https://docs.novu.co/platform/integrations/demo-integration.md).

**Inference:** seeded users in the DevUI switcher have addresses these senders would reject. Their in-app feeds should still work, because each is just a user ID.

### Leaving

**Inference:** the send calls are easy to replace. The work is in the feed history, read states, preferences and templates, which live with the vendor. The email provider account and domain stay ours, which softens the exit.

- **Knock:** messages can be [listed per user](https://docs.knock.app/api-reference/users/list_messages), but only within the 30-day log window. Older items come from the [feed endpoint](https://docs.knock.app/manage-your-account/data-retention.md).
- **Novu:** can be [self-hosted](https://docs.novu.co/community/self-hosting-novu/overview.md), but that means running MongoDB and Redis, which defeats the reason for a vendor.
- **Courier:** no bulk inbox export was found in the docs. Not confirmed either way.

Keeping our own record of each Notification and using the vendor only for delivery would make any of them easier to leave.

### Looked at and set aside

- **[SuprSend](https://www.suprsend.com/pricing):** 10,000 free notifications, then $100 a month [billed annually](https://www.suprsend.com/pricing). It has [ready-made and headless React options](https://docs.suprsend.com/docs/react-inbox-integration.md) and [three default workspaces](https://docs.suprsend.com/docs/workspaces.md). A credible fallback, but choosing a data region is Enterprise only.
- **[MagicBell](https://www.magicbell.com/pricing):** 1,000 free deliveries, then $249 a month. The free tier is a tenth of the others.
- **[NotificationAPI](https://www.pingram.io/pricing):** its pricing page now redirects to Pingram, whose [docs](https://www.pingram.io/docs) cover email, SMS and voice and do not mention an in-app feed. Its React package is [still on npm](https://registry.npmjs.org/@notificationapi/react).
- **OneSignal:** in-app messages are [for mobile apps only](https://documentation.onesignal.com/docs/en/in-app-messages-setup), and no web feed was found.

## Email-only services

None of these provides an in-app list. They pair with our own list, or sit behind a platform above.

| | Free | First paid step | Node package | Testing | Storage |
| --- | --- | --- | --- | --- | --- |
| Resend | [3,000/month, 100/day](https://resend.com/docs/knowledge-base/account-quotas-and-limits.md) | [$20/month for 50,000](https://resend.com/pricing) | [`resend`](https://registry.npmjs.org/resend) 6.51.2 | [Test addresses](https://resend.com/docs/dashboard/emails/send-test-emails.md) for delivered, bounced, spam | [US only](https://resend.com/docs/dashboard/domains/regions.md) |
| Postmark | [100/month](https://postmarkapp.com/pricing) | [$15/month for 10,000](https://postmarkapp.com/pricing) | [`postmark`](https://registry.npmjs.org/postmark) 5.1.1 | [Sandbox servers](https://postmarkapp.com/developer/user-guide/sandbox-mode), which count towards the quota | [US](https://postmarkapp.com/eu-privacy) |
| Amazon SES | [New-customer AWS credits only](https://aws.amazon.com/ses/pricing/) | [$0.16 per 1,000](https://aws.amazon.com/ses/pricing/) on the default plan, $0.10 à la carte | [`@aws-sdk/client-sesv2`](https://registry.npmjs.org/@aws-sdk/client-sesv2) 3.1197.0 | [Sandbox](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html): 200/day, verified recipients only | Not confirmed |
| Mailgun | [3,000/month, 100/day](https://www.mailgun.com/pricing/) | [$15/month for 10,000](https://www.mailgun.com/pricing/) | [`mailgun.js`](https://registry.npmjs.org/mailgun.js) 14.1.2 | Not checked | Not checked |
| SendGrid | [60-day trial, 100/day](https://www.twilio.com/en-us/products/email-api/pricing) | [From $19.95/month](https://www.twilio.com/en-us/products/email-api/pricing) | [`@sendgrid/mail`](https://registry.npmjs.org/@sendgrid/mail) 8.1.6 | Not checked | Not checked |
| Cloudflare Email | [Verified addresses only](https://developers.cloudflare.com/email-service/platform/pricing/) | [3,000 included on Workers Paid, then $0.35 per 1,000](https://developers.cloudflare.com/email-service/platform/pricing/) | Not checked; has a REST API | Not checked | Not checked |

**Resend** is the best fit of these for a small launch: a usable free tier, a cheap next step and good test addresses. Points to know:

- Until we verify a domain, it only sends to [our own account address](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain.md).
- [Idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys.md) stop a retried request sending twice within 24 hours.
- It skips addresses that [bounced or reported spam](https://resend.com/docs/dashboard/emails/email-suppressions.md) without any work from us.
- It does not manage unsubscribes for this kind of email. [We add the header and the page](https://resend.com/docs/dashboard/emails/add-unsubscribe-to-transactional-emails.md).
- Data is kept [30 days](https://resend.com/pricing), always in the US, even when sending from Ireland.
- No separate test environment was found in its docs. Separate API keys can be [limited to sending and to one domain](https://resend.com/docs/api-reference/api-keys/create-api-key).

**Postmark** is the closest alternative. It has a real sandbox and [45 days of history](https://postmarkapp.com/eu-privacy). Its free plan is only big enough for testing, and new accounts can send only to their own domains [until approved](https://postmarkapp.com/support/article/1084-how-does-the-account-approval-process-work), typically in under 24 hours on weekdays.

**Amazon SES** is the cheapest at volume, but needs [an access request to leave the sandbox](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html) and more setup.

**Leaving** an email-only service is the easiest exit here. **Inference:** it is one send call, some DNS records and the suppression list. [React Email](https://react.email/docs/introduction) templates render to HTML that works with any provider. Use the [`react-email`](https://registry.npmjs.org/react-email) package: npm marks [`@react-email/components`](https://registry.npmjs.org/@react-email/components) as no longer supported.

## Strongest candidates

### Our own in-app list plus Resend

- **For:** one vendor. It receives only an address and the email itself. The list uses Cadence's own components, loads with the page and works offline in development with the DevUI user switcher. Instant updates are not required, which removes the hardest part of building a feed.
- **Against:** we build and maintain the table, read state, preferences, unsubscribe page and any retries. The daily cap is the first limit we would meet.
- **Cost:** free to start, then $20 a month.

### Knock plus an email provider

- **For:** the feed, preferences, retries and environments are all in the free tier. Feed items never expire, and EU storage is available on every plan.
- **Against:** a second vendor holds user records. The feed renders only in the browser unless we call the API ourselves. Knock branding stays until the $250 plan. In-app plus email uses two messages, so 10,000 covers about 5,000 Notifications.
- **Cost:** free to start, then $250 a month plus email.

### Courier plus an email provider

- **For:** no jump in price: past 10,000 sends it is $0.005 each. In-app plus email can count as one send. It has the longest retries and the clearest statement on server rendering.
- **Against:** a second vendor holds user records, and profiles need creating or passing in. Blocked sends still count. EU storage needs a card on file.
- **Cost:** free to 10,000 sends. 11,000 would cost $55, because the first 10,000 are then charged too. Email is extra.

**Novu is a close fourth.** Its $30 plan is the cheapest paid step of the three platforms. It falls behind for Cadence because email sends are never retried and the free plan stops at five workflows. **Inference:** with roughly one workflow per Notification type, five may be too few.

## Not verified

- **No SDK was run**, so nothing here is tested against Cadence's React 19 and React Router 8 setup. A prototype should check this.
- Whether Knock and Novu branding appears when we build our own list with their hooks. Both sell its removal as a paid feature.
- Whether Courier's free plan allows custom environments, given the conflict between its two pages.
- Whether Courier shows any branding on its free plan.
- Brevo's prices, which did not load, so it is left out.
- The cells marked "Not checked" or "Not confirmed" above.

## Questions this raises

1. How many students might one event notify at once? Above 100, free Resend is not enough, and sending needs to be spread out or paid for.
2. Does email need to survive a provider outage? If so, our own option needs a stored queue or retry, which the app does not have today.
3. Is storing student email addresses and Notification text in the US acceptable? If not, Resend and Postmark are both out.
4. Should email contain the comment text, or only a link? That decides how much personal data any vendor holds.
5. Is there a domain we can verify for sending? Resend needs one before emailing real users.
