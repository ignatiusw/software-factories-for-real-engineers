import { createElement } from "react";
import { renderToString } from "react-dom/server";
import {
  createRequestHandler,
  Outlet,
  ServerRouter,
  UNSAFE_withComponentProps as withComponentProps,
  UNSAFE_withErrorBoundaryProps as withErrorBoundaryProps,
  type ServerBuild,
} from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "~/db/schema";
import { NotificationType } from "~/db/schema";
import type { OptionalEmailType } from "~/lib/email-choices";
import { createTestKnockGateway } from "~/test/knock-gateway";
import { requestAs } from "~/test/requests";
import { createTestDb, seedBaseData } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;
let gateway: ReturnType<typeof createTestKnockGateway>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

vi.mock("~/lib/knock-gateway.server", () => ({
  get knockGateway() {
    return gateway;
  },
}));

import { readNotificationSettings } from "~/lib/notification-settings.server";
import { createTurnOffLinks, turnOffLinks } from "~/lib/turn-off-links.server";
import { ALL_SETTINGS } from "~/test/fake-knock";
import * as linkRoute from "./turn-off-emails.$token";
import * as pageRoute from "./turn-off-emails.$token.confirm";

const { NewReply, NewQuestion, RefundRequest } = NotificationType;
const ALL_ON = { [NewReply]: true, [NewQuestion]: true, [RefundRequest]: true };
const BROKEN =
  "This link doesn't work. You can change your emails in Settings.";

const ROUTES = [
  { id: "root", path: "", module: { default: () => createElement(Outlet) } },
  {
    id: "link",
    parentId: "root",
    path: "turn-off-emails/:token",
    module: linkRoute,
  },
  {
    id: "page",
    parentId: "root",
    path: "turn-off-emails/:token/confirm",
    // As React Router's Vite plugin does when it builds a page. Its types don't
    // know which params this route has.
    module: {
      ...pageRoute,
      default: withComponentProps(pageRoute.default as never),
      ErrorBoundary: withErrorBoundaryProps(pageRoute.ErrorBoundary as never),
    },
  },
];

// React Router's own server, with only these routes. It decides which requests
// from other websites to refuse, and that depends on what a route exports.
const handle = createRequestHandler(
  {
    ssr: true,
    isSpaMode: false,
    basename: "/",
    publicPath: "/",
    assetsBuildDirectory: "",
    future: {},
    prerender: [],
    routeDiscovery: { mode: "initial" },
    routes: Object.fromEntries(ROUTES.map((route) => [route.id, route])),
    assets: {
      version: "test",
      url: "",
      entry: { module: "", imports: [] },
      routes: Object.fromEntries(
        ROUTES.map(({ id, parentId, path }) => [
          id,
          { id, parentId, path, module: "", hasLoader: id !== "root" },
        ])
      ),
    },
    entry: {
      module: {
        default: (
          request: Request,
          status: number,
          headers: Headers,
          context: Parameters<typeof ServerRouter>[0]["context"]
        ) =>
          new Response(
            renderToString(
              createElement(ServerRouter, { context, url: request.url })
            ),
            { status, headers }
          ),
      },
    },
  } as unknown as ServerBuild,
  "test"
);

let personId: number;
let otherId: number;

const linkFor = (type: OptionalEmailType) =>
  turnOffLinks.pathFor(personId, type);

/** Follows a link, or presses a button on its page. */
async function visit(
  path: string,
  { on, as = null }: { on?: boolean; as?: number | null } = {}
) {
  let response = await handle((await requestAs(as, path)).request);
  const location = response.headers.get("Location");
  if (location && on === undefined)
    response = await handle((await requestAs(as, location)).request);
  if (on !== undefined) {
    const { request } = await requestAs(as, location ?? path, {
      form: { on: String(on) },
      headers: { Origin: "http://localhost" },
    });
    response = await handle(request);
  }
  const html = await response.text();
  return {
    status: response.status,
    html,
    text: html
      .replace(/<(script|template)[^>]*>.*?<\/\1>/gs, "")
      .replace(/<!--.*?-->/g, "")
      .replace(/<[^>]*>/g, " ")
      .replaceAll("&#x27;", "'")
      .replace(/\s+/g, " ")
      .replaceAll(" .", ".")
      .trim(),
  };
}

const ONE_CLICK = { "List-Unsubscribe": "One-Click" };

/** What the mail app's own unsubscribe button does. */
const pressInMailApp = (
  path: string,
  {
    origin,
    body = new URLSearchParams(ONE_CLICK),
  }: { origin?: string; body?: BodyInit } = {}
) =>
  handle(
    new Request(new URL(path, "http://localhost"), {
      method: "POST",
      body,
      headers: origin ? { Origin: origin } : {},
    })
  );

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  testDb = createTestDb();
  gateway = createTestKnockGateway();
  const base = seedBaseData(testDb);
  personId = base.user.id;
  otherId = base.instructor.id;
});

describe("the page", () => {
  it.each<{ type: OptionalEmailType; before: string; after: string }>([
    {
      type: NewReply,
      before:
        "Turn off reply emails? You'll still see new replies in the bell on Cadence. Turn off these emails",
      after: "Reply emails are off. Turn them back on",
    },
    {
      type: NewQuestion,
      before:
        "Turn off question emails? You'll still see new questions in the bell on Cadence. Turn off these emails",
      after: "Question emails are off. Turn them back on",
    },
    {
      type: RefundRequest,
      before:
        "Turn off refund request emails? You'll still see new refund requests in the bell on Cadence. Turn off these emails",
      after: "Refund request emails are off. Turn them back on",
    },
  ])(
    "asks first, then turns off only $type",
    async ({ type, before, after }) => {
      const opened = await visit(linkFor(type));

      expect(opened.status).toBe(200);
      expect(opened.text).toContain(before);
      expect(await gateway.getEmailChoices(personId)).toEqual(ALL_ON);

      expect((await visit(linkFor(type), { on: false })).text).toContain(after);
      expect(await gateway.getEmailChoices(personId)).toEqual({
        ...ALL_ON,
        [type]: false,
      });
    }
  );

  it("changes the person the link names, whoever is signed in", async () => {
    await visit(linkFor(NewReply), { on: false, as: otherId });

    expect((await gateway.getEmailChoices(personId))[NewReply]).toBe(false);
    expect(await gateway.getEmailChoices(otherId)).toEqual(ALL_ON);
  });

  it("turns the emails back on, and leaves the others as they are", async () => {
    await visit(linkFor(NewQuestion), { on: false });
    await visit(linkFor(NewReply), { on: false });

    const page = await visit(linkFor(NewReply), { on: true });

    expect(page.text).toContain(
      "Reply emails are back on. Turn off these emails"
    );
    expect(await gateway.getEmailChoices(personId)).toEqual({
      ...ALL_ON,
      [NewQuestion]: false,
    });
  });

  it("says so when Knock can't be reached, and trying again works", async () => {
    gateway.choiceBehavior = "fail";

    // Opening it doesn't need Knock.
    expect((await visit(linkFor(NewReply))).text).toContain(
      "Turn off reply emails?"
    );
    const failed = await visit(linkFor(NewReply), { on: false });
    expect(failed.status).toBe(502);
    expect(failed.text).toContain(
      "We couldn't turn these emails off just now. Try again"
    );
    expect(failed.html).toMatch(/name="on" value="false"/);

    gateway.choiceBehavior = "accept";
    expect((await visit(linkFor(NewReply), { on: false })).text).toContain(
      "Reply emails are off."
    );
  });

  it("tries the same change again when turning them back on fails", async () => {
    await visit(linkFor(NewReply), { on: false });
    gateway.choiceBehavior = "fail";

    const failed = await visit(linkFor(NewReply), { on: true });

    expect(failed.text).toContain(
      "We couldn't turn these emails back on just now. Try again"
    );
    expect(failed.html).toMatch(/name="on" value="true"/);
  });

  it("never shows who the link is for", async () => {
    const pages = [
      await visit(linkFor(NewReply), { as: personId }),
      await visit(linkFor(NewReply), { as: personId, on: false }),
    ];
    gateway.choiceBehavior = "fail";
    pages.push(await visit(linkFor(NewReply), { as: personId, on: false }));

    const person = testDb
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, personId))
      .get();
    for (const { html } of pages) {
      expect(html).not.toContain(person?.name);
      expect(html).not.toContain(person?.email);
    }
  });
});

describe("the mail app's unsubscribe button", () => {
  it.each([
    { origin: undefined },
    { origin: "https://mail.example.com" },
    { origin: "null" },
  ])("turns off that type at once, from $origin", async ({ origin }) => {
    const response = await pressInMailApp(linkFor(NewReply), { origin });

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
    expect(await gateway.getEmailChoices(personId)).toEqual({
      ...ALL_ON,
      [NewReply]: false,
    });
    expect(await gateway.getEmailChoices(otherId)).toEqual(ALL_ON);
  });

  it("can send its form as multipart", async () => {
    const body = new FormData();
    body.set("List-Unsubscribe", "One-Click");

    expect((await pressInMailApp(linkFor(NewReply), { body })).status).toBe(
      200
    );
    expect((await gateway.getEmailChoices(personId))[NewReply]).toBe(false);
  });

  it.each([
    { name: "another form", body: new URLSearchParams({ a: "b" }) },
    { name: "something else", body: "hello" },
  ])("ignores $name", async ({ body }) => {
    expect((await pressInMailApp(linkFor(NewReply), { body })).status).toBe(
      400
    );
    expect(await gateway.getEmailChoices(personId)).toEqual(ALL_ON);
  });

  it("reports a failure when Knock can't be reached", async () => {
    gateway.choiceBehavior = "fail";

    expect((await pressInMailApp(linkFor(NewReply))).status).toBe(502);
  });
});

describe("a broken link", () => {
  const tamper: { how: string; path: () => string }[] = [
    {
      how: "names another person",
      path: () => linkFor(NewReply).replace(`.${personId}.`, `.${otherId}.`),
    },
    {
      how: "names another type",
      path: () => linkFor(NewReply).replace(NewReply, NewQuestion),
    },
    {
      how: "names an email that is always sent",
      path: () =>
        linkFor(NewReply).replace(NewReply, NotificationType.RefundDecision),
    },
    {
      how: "was cut short",
      path: () => linkFor(NewReply).slice(0, -1),
    },
    {
      how: "has no signature",
      path: () => `/turn-off-emails/${NewReply}.${personId}`,
    },
    { how: "is nonsense", path: () => "/turn-off-emails/hello" },
    {
      how: "was signed with another secret",
      path: () =>
        createTurnOffLinks(readNotificationSettings(ALL_SETTINGS)).pathFor(
          personId,
          NewReply
        ),
    },
    {
      how: "is for someone whose account was removed",
      path: () => turnOffLinks.pathFor(9999, NewReply),
    },
  ];

  it.each(tamper)("is refused when it $how", async ({ path }) => {
    const save = vi.spyOn(gateway, "setEmailChoice");

    for (const page of [
      await visit(path()),
      await visit(path(), { on: false }),
      await visit(path(), { on: true }),
    ]) {
      expect(page.status).toBe(404);
      expect(page.text).toContain(BROKEN);
      expect(page.html).toContain('href="/settings"');
      expect(page.html).not.toContain("<button");
    }
    expect((await pressInMailApp(path())).status).toBe(404);
    expect(save).not.toHaveBeenCalled();
  });
});
