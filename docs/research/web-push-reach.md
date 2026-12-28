# How many people would web push really reach?

Research for [#8](https://github.com/ignatiusw/software-factories-for-real-engineers/issues/8). Checked 2026-12-28. This sets out the facts and doesn't make the final choice.

Web push means a notification from the browser or operating system that can appear when Cadence isn't open. It is separate from the in-app bell, which needs none of what follows.

## Plain summary

- **Who it could reach:** people on Chrome, Edge, Firefox or Samsung Internet on a computer or Android phone, and Safari on a Mac, who also say yes to a permission prompt.
- **Who it wouldn't:** almost everyone on iPhone and iPad, unless they first add Cadence to their Home Screen; anyone who ignores or blocks the prompt; and people in private windows or embedded in-app browsers.
- **Realistic size:** a minority, probably somewhere around 10–20% of people even if everyone were asked. That is a rough estimate from old, cross-site figures, not a forecast (see [Estimate](#a-rough-estimate)). Nobody has measured Cadence's own audience.
- **Effort:** the sending code is small. The lasting work is keeping a list of each person's browsers, clearing out dead entries, handling failed sends, and designing the ask, especially the iPhone steps. A vendor takes over much of the sending and storage, but not the service worker file, the ask or the iPhone steps.
- **What it adds over email:** speed and visibility for people who opt in. For events that aren't urgent, that adds little, and it can't replace email because most people wouldn't have it.

## 1. Browser and device support

| Where | Works? | Condition |
| --- | --- | --- |
| Chrome, Edge, Firefox on desktop | Yes | Permission granted |
| Safari on Mac | Yes | Safari 16+ on macOS 13 Ventura or later |
| Chrome, Firefox, Samsung Internet on Android | Yes | Permission granted |
| iPhone and iPad, any browser tab | **No** | None available |
| iPhone and iPad, Cadence added to the Home Screen | Yes | iOS/iPadOS 16.4+, opened from the icon, then permission granted |
| Embedded web views inside other Android apps | No | None available |

Source: MDN browser-compat-data for [PushManager](https://github.com/mdn/browser-compat-data/blob/main/api/PushManager.json) and [Notification](https://github.com/mdn/browser-compat-data/blob/main/api/Notification.json). Chrome's data also says notifications don't work in incognito.

**Is the browser running?** On Android, a push wakes the browser. On desktop, the browser must be running, though it needs no open window ([web.dev](https://web.dev/articles/push-notifications-faq)). caniuse carries the same caveat for desktop Chrome, Edge and Firefox ([data](https://github.com/Fyrd/caniuse/blob/main/features-json/push-api.json)). Messages sent meanwhile wait at the push service until their expiry time, which the sender sets, though the service may drop them sooner ([RFC 8030 §5.2](https://www.rfc-editor.org/rfc/rfc8030.html#section-5.2)).

### What iPhone and iPad require

1. The person adds Cadence to their Home Screen by hand, through the Share menu ([Apple](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios)).
2. They open it from that icon and tap a button of ours. Only then may we ask ([WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)).
3. They tap Allow.

- **Manifest:** iOS 16.4 to 18 needs a web app manifest with `display` set to `standalone` or `fullscreen` ([WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)). From iOS 26, any site added to the Home Screen opens as a web app by default, unless the person turns that off ([WebKit](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/)). This removes a setup step for us, not the Home Screen step for them.
- **Still true today:** current caniuse data lists iOS 27.0 to 27.3 as partial support, "Requires website to first be added to the Home Screen" ([data](https://github.com/Fyrd/caniuse/blob/main/features-json/push-api.json)). WebKit's [27.0](https://webkit.org/blog/18325/webkit-features-for-safari-27-0/) and [27.3](https://webkit.org/blog/18661/webkit-features-for-safari-27-3/) posts announce no change to this.
- **Chrome on iPhone:** same rule. It can add sites to the Home Screen, but a tab can't ask (vendor documentation: [OneSignal](https://documentation.onesignal.com/docs/en/web-push-for-ios)).
- **Refusals stick:** after Don't Allow, the person must remove and re-add the icon to be asked again. Removing the icon also deletes the subscription (vendor documentation: [OneSignal](https://documentation.onesignal.com/docs/en/web-push-for-ios)).
- **No Apple Developer membership** is needed ([Apple](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)).

### How common are iPhones?

These are shares of web traffic, not of people, and not of Cadence's audience.

| Region, November 2026 | iOS share of all traffic | Source |
| --- | --- | --- |
| Worldwide | 17.9% | [StatCounter](https://gs.statcounter.com/os-market-share) |
| United States | 27.7% (56.7% of phones) | [StatCounter, all](https://gs.statcounter.com/os-market-share/all/united-states-of-america), [mobile](https://gs.statcounter.com/os-market-share/mobile/united-states-of-america) |

caniuse, updated 17 December 2026, puts full push support at 83.3% of global usage and partial support at 13.6%. Nearly all of the partial group is iPhone and iPad ([data](https://github.com/Fyrd/caniuse/blob/main/fulldata-json/data-2.0.json)).

## 2. How often people say yes

### Published by browser makers

| Finding | Source and age |
| --- | --- |
| 12% of notification prompts granted on desktop, 23% on Android | Chrome telemetry, [USENIX Security 2021](https://www.usenix.org/conference/usenixsecurity21/presentation/bilogrevic) |
| About 99% of prompts not accepted and 48% actively denied. In one month, 1.45 billion prompts led to 23.66 million acceptances (1.6%) | Firefox, [Mozilla 2019](https://blog.mozilla.org/futurereleases/2019/11/04/restricting-notification-permission-prompts-in-firefox/) |
| Prompts shown after the person interacted: accepted 24% of the time by existing users and 56% by new users | Firefox study, [same post](https://blog.mozilla.org/futurereleases/2019/11/04/restricting-notification-permission-prompts-in-firefox/) |
| Fewer than 1% of all notifications get any interaction | Chrome, [Google 2025](https://blog.google/chromium/automatic-notification-permission/) |

How to read these:

- They count prompts, not people, and cover every kind of site, including spammy ones. Cadence's signed-in students may well be more willing, but no source here shows that.
- The Firefox figures suggest timing matters. They cover only people who had already interacted, so they are not a share of all visitors.
- These grant rates predate later browser changes. I found no newer first-party rates.

### Published by vendors (treat as marketing benchmarks)

Vendors sell push, and their customers have chosen to use it.

- Batch reports a 5.6% average web opt-in for cosmetics and luxury, and 12% for one customer ([Batch](https://batch.com/web-push)). Its 2025 report puts its best industry, services, at 86.1% ([Batch](https://batch.com/ressources/etudes/benchmark-notifications-push-crm-mobile)). The pages don't give a denominator, so these numbers can't be compared.
- Batch's 2026 median open rate for web push is 0.39% for campaigns and 1.69% for messages triggered by something the person did ([Batch](https://batch.com/push-notification-benchmark-2026)). Direct taps only.
- I found no web push opt-in benchmark for education. App opt-in rates are often quoted instead, but they are a different thing.

### Rules on when we may ask

- **Safari and Firefox:** only after a click or tap ([Apple](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers); [Firefox 72+, MDN data](https://github.com/mdn/browser-compat-data/blob/main/api/Notification.json)).
- **Chrome:** the compatibility data lists no such requirement, but Google advises against asking on page load and recommends asking in context ([Chrome, July 2026](https://developer.chrome.com/blog/notification-prompts-android)). Chrome shows a quieter prompt on sites with very low acceptance and to people who usually block ([Chromium](https://blog.chromium.org/2020/01/introducing-quieter-permission-ui-for.html)).
- **Block is close to final:** the site can't ask again, and the person must undo it in browser settings ([web.dev](https://web.dev/articles/push-notifications-subscribing-a-user)).
- **New on Android from Chrome 155:** the prompt no longer blocks the page and can time out with no answer. People can opt in later from Chrome's site controls, so our code must watch for permission changes ([Chrome, July 2026](https://developer.chrome.com/blog/notification-prompts-android)).
- **Permission can be withdrawn for people:** Chrome removes it from sites with very low engagement and high volume, but not from installed web apps ([Google 2025](https://blog.google/chromium/automatic-notification-permission/)). Google's August 2026 post describes it more broadly, as sites a person hasn't recently engaged with ([Google 2026](https://blog.google/security/the-multi-layered-defenses-that-harden-chrome-against-abusive-notifications/)). A student who drifts away could therefore lose push as well.

The safe pattern for every browser is a button in the app, tied to something the person just did, never a prompt on page load.

### A rough estimate

Illustration only: usable browser share × Chrome's published grant rates.

| | Worldwide mix | United States mix |
| --- | --- | --- |
| Browser can do it from a normal tab | about 83% | about 72% |
| Then says yes (12% to 23%) | **about 10% to 19%** | **about 9% to 17%** |

This assumes everyone sees one prompt, treats traffic share as people, uses rates published in 2021, and counts iPhone as zero. The US row simply subtracts iOS and ignores other unsupported browsers. A well-timed ask could do better. People who never reach the ask, turn push off, or change browser push it lower.

## 3. What we would build and operate

Cadence has none of this today: there is no service worker, manifest or push library in the repo at commit `71fa96e`.

**Build once**

- **Service worker:** a small script the browser runs in the background to show the notification and open the right page when tapped. It must show something every time; if not, Safari revokes permission ([Apple](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)).
- **Manifest and icons:** needed for iOS 16.4 to 18.
- **Keys:** one VAPID key pair, which proves messages come from us. Generate once and reuse ([web-push](https://github.com/web-push-libs/web-push#readme)). Each subscription is tied to the public key, and a push service must reject messages signed with a different one ([RFC 8292 §4.2](https://www.rfc-editor.org/rfc/rfc8292.html#section-4.2)). Losing or changing the key therefore means everyone must subscribe again.
- **Subscriptions table:** one row per browser, not per person, holding an endpoint address and encryption keys linked to the user. The endpoint must be kept secret, and the subscribe route needs CSRF protection ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Push_API)).
- **The ask:** a button, a state for "blocked", iPhone Home Screen instructions, and an off switch.
- **Sending:** the `web-push` Node library handles encryption and signing. It is maintained: 4.0.0 was published in November 2026 ([npm](https://www.npmjs.com/package/web-push), [releases](https://github.com/web-push-libs/web-push/releases)). Its types package was still at 3.6.4 when checked.
- **HTTPS** in production ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/PushManager/subscribe)).

**Operate from then on**

- **Expired subscriptions:** a push service may expire one at any time ([RFC 8030 §7.3](https://www.rfc-editor.org/rfc/rfc8030.html#section-7.3)). The standard signals this with 404; Apple uses 410 ([Apple](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers)). Delete the row on either, but log 404s from Apple, which it defines as a bad request path. The `pushsubscriptionchange` event can report changes, but browsers only *may* fire it when permission is revoked ([W3C Push API](https://www.w3.org/TR/push-api/)), so failed sends remain the main clean-up signal.
- **Failures and limits:** handle 429 and 5xx responses. Apple and Google both throttle ([Apple](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers), [Google](https://blog.google/security/the-multi-layered-defenses-that-harden-chrome-against-abusive-notifications/)). One event can mean several outgoing requests per person, and Cadence has no background jobs to run or retry them in.
- **Shared computers (our inference):** a subscription belongs to the browser. Unless logging out removes it, the next person could see the last person's notifications.
- **Testing** across Chrome, Firefox, Safari on Mac, Android and a real iPhone, as browser rules keep changing.

There is no per-message fee in the standard itself, and Apple needs no paid membership. The cost is the build and upkeep.

**With a vendor:** OneSignal, as one example, manages keys and stores subscriptions, but still requires its service worker on our site, HTTPS, and a manifest plus Home Screen step for iPhone ([setup](https://documentation.onesignal.com/docs/en/web-push-setup), [iOS](https://documentation.onesignal.com/docs/en/web-push-for-ios)). Comparing vendors belongs to other tickets.

**Declarative Web Push** lets Safari show a notification with no service worker, from iOS 18.4 and macOS 15.5 ([WebKit](https://webkit.org/blog/16535/meet-declarative-web-push/)). It is now in the W3C draft. I didn't confirm support in Chrome or Firefox, so assume the service worker is still needed.

## 4. What it adds over email, when nothing is urgent

| | Email | Web push |
| --- | --- | --- |
| Who can get it | Every Cadence user has a required email address (`app/db/schema.ts`) | Only people who opted in, per browser |
| iPhone and iPad | Works | Needs the Home Screen step |
| If they're away | Waits in the inbox | Waits until its expiry time, then is lost |
| Finding it later | Searchable | Easily dismissed; the in-app list would be the record |
| Speed | Depends on when they check | Appears at once if the device is on and the browser can receive |
| Off switch | Ours, by type | Ours by type, plus the browser's, which stops everything |

The table is largely reasoning from the facts above. Push's real advantage is immediacy, which matters most for live sessions, deadlines or chat-like replies. The map says instant updates aren't required. Push would also be a third channel to keep in step with in-app and email, so one event doesn't notify someone three times.

I found no independent study comparing web push with email for course platforms.

## Not verified

- Cadence's real browser and device mix, which matters more than any figure here.
- Current (2025–2026) grant rates from Chrome, Firefox or Safari. Apple publishes none that I found.
- How many iPhone users add sites to their Home Screen. I found no reliable figure.
- Whether Declarative Web Push works outside Safari.
- Firefox receiving push while closed: a search extract of [Mozilla's help page](https://support.mozilla.org/en-US/kb/push-notifications-firefox) says some Windows users have this, but the page blocked direct reading.
- The Mozilla 2019 post was read through a page-reading tool, because direct download was blocked.
- Nothing was tested on real devices. Findings come from documentation and data.

## Questions this raises

1. What browsers and devices do Cadence's students and instructors use? Simple analytics would answer it.
2. Is any planned Notification urgent enough to need push?
3. If push is left out for now, should the design keep room for a third channel?
