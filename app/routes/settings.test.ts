import { createElement } from "react";
import { renderToReadableStream } from "react-dom/server";
import { createRoutesStub, RouterContextProvider } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "~/db/schema";
import { NotificationType, UserRole } from "~/db/schema";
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

import type { Route } from "./+types/settings";
import Settings, { action, clientAction, loader } from "./settings";

const PAGE = "/settings";
const { NewReply, NewQuestion, RefundRequest } = NotificationType;

let studentId: number;
let instructorId: number;
let adminId: number;

const routeArgs = async (
  userId: number | null,
  form?: Record<string, string>
) => ({
  ...(await requestAs(userId, PAGE, { form })),
  params: {},
  pattern: "/settings" as const,
});

const load = async (userId: number) => loader(await routeArgs(userId));

const submit = async (userId: number | null, form: Record<string, string>) =>
  action(await routeArgs(userId, form));

const choose = (userId: number | null, type: string, on: boolean) =>
  submit(userId, { intent: "set-email-choice", type, on: String(on) });

/**
 * What the browser's fetcher gets after pressing a switch. Pass `callServer` to
 * change what happens on the way to the server.
 */
async function chooseInBrowser(
  type: OptionalEmailType,
  callServer = () => choose(studentId, type, false)
) {
  const { request, url } = await routeArgs(studentId, {
    intent: "set-email-choice",
    type,
    on: "false",
  });
  return clientAction({
    request,
    url,
    params: {},
    pattern: "/settings",
    context: new RouterContextProvider(),
    // Its type is written for the values the browser gets, already unwrapped.
    serverAction: callServer as Route.ClientActionArgs["serverAction"],
  });
}

/** Makes this person the instructor of the only course. */
function teach(userId: number) {
  testDb.update(schema.courses).set({ instructorId: userId }).run();
  return userId;
}

/** The switches this person sees, in order. */
async function switchesFor(userId: number) {
  const { emailChoices } = await load(userId);
  return (await emailChoices).map(({ type, on }) => [type, on]);
}

// createRoutesStub gives a component the same props the app does, but its types
// don't say so.
const SettingsPage = (props: Route.ComponentProps) =>
  createElement(Settings, props);

/** The page once everything on it has loaded, or failed to. */
async function readPage(userId: number) {
  const loaderData = await load(userId);
  const Stub = createRoutesStub([
    { id: "settings", path: PAGE, Component: SettingsPage },
  ]);
  const stream = await renderToReadableStream(
    createElement(Stub, {
      initialEntries: [PAGE],
      hydrationData: { loaderData: { settings: loaderData } },
    }),
    { onError: () => {} }
  );
  await stream.allReady;
  const html = await new Response(stream).text();
  return {
    text: html.replace(/<[^>]*>/g, "").replaceAll("&#x27;", "'"),
    switches: html.match(/role="switch"/g)?.length ?? 0,
  };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  testDb = createTestDb();
  gateway = createTestKnockGateway();
  const base = seedBaseData(testDb);
  studentId = base.user.id;
  instructorId = base.instructor.id;
  adminId = testDb
    .insert(schema.users)
    .values({ name: "Grace", email: "grace@example.com", role: UserRole.Admin })
    .returning()
    .get().id;
});

describe("which switches each person gets", () => {
  it.each([
    { who: "a Student", id: () => studentId, types: [NewReply] },
    {
      who: "an Instructor",
      id: () => instructorId,
      types: [NewReply, NewQuestion],
    },
    { who: "an Admin", id: () => adminId, types: [NewReply, RefundRequest] },
    {
      who: "a Student who teaches a course",
      id: () => teach(studentId),
      types: [NewReply, NewQuestion],
    },
    {
      who: "an Admin who teaches a course",
      id: () => teach(adminId),
      types: [NewReply, NewQuestion, RefundRequest],
    },
  ])("$who sees theirs, all on at first", async ({ id, types }) => {
    const userId = id();
    expect(await switchesFor(userId)).toEqual(
      types.map((type) => [type, true])
    );

    const page = await readPage(userId);
    expect(page.switches).toBe(types.length);
    expect(page.text).toContain("Email notifications");
    expect(page.text).toContain("Refund decisions are always emailed");
    expect(page.text).toContain("always appear in the bell");
  });
});

describe("changing a switch", () => {
  it("leaves the person's other types and other people alone", async () => {
    await choose(instructorId, NewReply, false);

    expect(await switchesFor(instructorId)).toEqual([
      [NewReply, false],
      [NewQuestion, true],
    ]);
    expect(await switchesFor(studentId)).toEqual([[NewReply, true]]);

    await choose(instructorId, NewQuestion, false);
    await choose(instructorId, NewReply, true);

    expect(await switchesFor(instructorId)).toEqual([
      [NewReply, true],
      [NewQuestion, false],
    ]);
  });

  it.each<{ who: string; id: () => number; type: OptionalEmailType }>([
    { who: "a Student", id: () => studentId, type: NewQuestion },
    { who: "a Student", id: () => studentId, type: RefundRequest },
    { who: "an Instructor", id: () => instructorId, type: RefundRequest },
    { who: "an Admin", id: () => adminId, type: NewQuestion },
  ])("refuses $who changing $type", async ({ id, type }) => {
    await expect(choose(id(), type, false)).rejects.toMatchObject({
      init: { status: 403 },
    });

    expect((await gateway.getEmailChoices(id()))[type]).toBe(true);
  });

  it("refuses an email that is always sent", async () => {
    expect(
      await choose(studentId, NotificationType.RefundDecision, false)
    ).toMatchObject({ init: { status: 400 } });
  });

  it("refuses a signed-out visitor", async () => {
    await expect(choose(null, NewReply, false)).rejects.toMatchObject({
      init: { status: 401 },
    });
  });

  it("lets someone who teaches a course turn off Question emails, whatever their role", async () => {
    await choose(teach(studentId), NewQuestion, false);

    expect(await switchesFor(studentId)).toEqual([
      [NewReply, true],
      [NewQuestion, false],
    ]);
  });

  it("throws when it can't be saved", async () => {
    gateway.choiceBehavior = "fail";

    await expect(choose(studentId, NewReply, false)).rejects.toMatchObject({
      init: { status: 502 },
    });

    gateway.choiceBehavior = "accept";
    expect(await switchesFor(studentId)).toEqual([[NewReply, true]]);
  });
});

describe("changing a switch in the browser", () => {
  // The status stops React Router from reloading the layout around Settings,
  // which would fail too and replace the page.
  const NOT_SAVED = { data: { success: false }, init: { status: 502 } };

  it("passes on that it was saved", async () => {
    expect(await chooseInBrowser(NewReply)).toEqual({ success: true });
  });

  // Anything thrown here would replace the whole of Settings.
  it("keeps Settings up when Knock can't be reached", async () => {
    gateway.choiceBehavior = "fail";

    expect(await chooseInBrowser(NewReply)).toMatchObject(NOT_SAVED);
  });

  it("keeps Settings up when Cadence can't be reached", async () => {
    expect(
      await chooseInBrowser(NewReply, () =>
        Promise.reject(new TypeError("Failed to fetch"))
      )
    ).toMatchObject(NOT_SAVED);
  });
});

describe("when the choices can't load", () => {
  it("says so in the card, and shows the rest of Settings", async () => {
    gateway.choiceBehavior = "fail";

    const page = await readPage(studentId);

    expect(page.text).toContain("Your email choices couldn't load");
    expect(page.switches).toBe(0);
    expect(page.text).toContain("Save Changes");
  });

  it("doesn't keep the rest of Settings waiting", async () => {
    gateway.choiceBehavior = "hang";

    expect((await load(studentId)).user.name).toBe("Test User");
  });
});

it("still saves the profile", async () => {
  gateway.choiceBehavior = "fail";

  expect(
    await submit(studentId, { intent: "save-profile", name: "Maya" })
  ).toEqual({ success: true });

  expect(
    testDb
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, studentId))
      .get()?.name
  ).toBe("Maya");
});
