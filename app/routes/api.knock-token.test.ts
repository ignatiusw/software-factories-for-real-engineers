import { generateKeyPairSync, verify } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  ALL_SETTINGS,
  fakeKnock,
  seedKnockPrefix,
  TEST_PREFIX,
} from "~/test/fake-knock";
import { requestAs } from "~/test/requests";
import { createTestDb, seedBaseData } from "~/test/setup";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const SETTINGS = {
  ...ALL_SETTINGS,
  KNOCK_SIGNING_KEY: privateKey
    .export({ type: "pkcs8", format: "pem" })
    .toString(),
};

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;
let knock: ReturnType<typeof fakeKnock>;
let env: Record<string, string>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

// The real gateway, with settings made up here.
vi.mock("~/lib/knock-gateway.server", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("~/lib/knock-gateway.server")>();
  return {
    ...original,
    get knockGateway() {
      return original.createKnockGateway(env);
    },
  };
});

import { loader } from "./api.knock-token";

beforeEach(() => {
  testDb = createTestDb();
  base = seedBaseData(testDb);
  seedKnockPrefix(testDb);
  knock = fakeKnock();
  env = SETTINGS;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const load = async (userId: number | null, path = "/api/knock-token") =>
  loader({
    ...(await requestAs(userId, path)),
    params: {},
    pattern: "/api/knock-token",
  });

/** Checks the signature as Knock does, and returns what the token says. */
function readToken(token: string | undefined) {
  const [header, claims, signature] = (token ?? "").split(".");
  const signed = verify(
    "RSA-SHA256",
    Buffer.from(`${header}.${claims}`),
    publicKey,
    Buffer.from(signature, "base64url")
  );
  expect(signed).toBe(true);
  return JSON.parse(Buffer.from(claims, "base64url").toString());
}

it("gives the signed-in person a one-hour token for their own feed", async () => {
  const { data, init } = await load(base.user.id);

  const claims = readToken(data.feed?.token);
  expect(claims.sub).toBe(`${TEST_PREFIX}${base.user.id}`);
  expect(claims.exp - claims.iat).toBe(3600);
  expect(claims.exp * 1000).toBeGreaterThan(Date.now());
  expect(data).toMatchObject({
    userId: base.user.id,
    feed: {
      knockUserId: claims.sub,
      publicKey: "pk_test_fake",
      feedChannelId: "11111111-1111-4111-8111-111111111111",
    },
  });
  expect(new Headers(init?.headers).get("cache-control")).toBe("no-store");
});

it("doesn't call Knock, and keeps the secrets on the server", async () => {
  const { data } = await load(base.user.id);

  expect(knock.requests).toEqual([]);
  expect(JSON.stringify(data)).not.toContain(SETTINGS.KNOCK_API_KEY);
  expect(JSON.stringify(data)).not.toContain("PRIVATE KEY");
});

it("ignores a request for somebody else's token", async () => {
  const other = `${TEST_PREFIX}${base.instructor.id}`;

  const { data } = await load(
    base.user.id,
    `/api/knock-token?userId=${base.instructor.id}&knockUserId=${other}`
  );

  expect(readToken(data.feed?.token).sub).toBe(`${TEST_PREFIX}${base.user.id}`);
});

it("gives nothing to someone who is signed out", async () => {
  await expect(load(null)).rejects.toMatchObject({ init: { status: 401 } });
});

it("gives nothing to someone whose account is gone", async () => {
  await expect(load(9999)).rejects.toMatchObject({ init: { status: 401 } });
});

it("says when Knock isn't set up", async () => {
  env = { NODE_ENV: "development" };

  const { data } = await load(base.user.id);

  expect(data).toEqual({ userId: base.user.id, feed: null });
});
