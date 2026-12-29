import { beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "~/db/schema";
import { setCurrentUserId } from "~/lib/session";
import { createTestDb, seedBaseData } from "~/test/setup";

let testDb: ReturnType<typeof createTestDb>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import { loader as courseLoader } from "./courses.$slug";
import { loader as moduleLoader } from "./courses.$slug.$moduleId";
import { loader as purchaseLoader } from "./courses.$slug.purchase";
import { loader as welcomeLoader } from "./courses.$slug.welcome";

let base: ReturnType<typeof seedBaseData>;
let moduleId: number;

async function requestAs(userId: number | null, path: string) {
  const url = `http://localhost${path}`;
  const headers = new Headers();
  if (userId !== null) {
    const setCookie = await setCurrentUserId(new Request(url), userId);
    headers.set("Cookie", setCookie.split(";")[0]);
  }
  return {
    request: new Request(url, { headers }),
    url: new URL(url),
    context: {} as never,
  };
}

function expectOutlineOnly(page: unknown) {
  const sent = JSON.stringify(page);
  expect(sent).toContain("Video lesson");
  expect(sent).toContain("Text lesson");
  expect(sent).not.toContain("Secret lesson text");
  expect(sent).not.toContain("https://youtube.example/secret-video");
  expect(sent).not.toContain("https://github.example/secret-code");
}

beforeEach(() => {
  testDb = createTestDb();
  base = seedBaseData(testDb);
  moduleId = testDb
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Module One", position: 1 })
    .returning()
    .get().id;
  testDb
    .insert(schema.lessons)
    .values([
      {
        moduleId,
        title: "Video lesson",
        content: "Secret lesson text",
        videoUrl: "https://youtube.example/secret-video",
        githubRepoUrl: "https://github.example/secret-code",
        position: 1,
      },
      {
        moduleId,
        title: "Text lesson",
        content: "Secret lesson text",
        videoUrl: "",
        position: 2,
      },
    ])
    .run();
});

describe("pages that list a course's lessons send only the outline", () => {
  it("on the course page", async () => {
    expectOutlineOnly(
      await courseLoader({
        ...(await requestAs(null, "/courses/test-course")),
        params: { slug: "test-course" },
        pattern: "/courses/:slug",
      })
    );
  });

  it("on the module page, which also says which lessons have a video", async () => {
    const page = await moduleLoader({
      ...(await requestAs(null, `/courses/test-course/${moduleId}`)),
      params: { slug: "test-course", moduleId: String(moduleId) },
      pattern: "/courses/:slug/:moduleId",
    });

    expectOutlineOnly(page);
    expect(page.module.lessons).toMatchObject([
      { title: "Video lesson", hasVideo: true },
      { title: "Text lesson", hasVideo: false },
    ]);
  });

  it("on the purchase page", async () => {
    expectOutlineOnly(
      await purchaseLoader({
        ...(await requestAs(base.user.id, "/courses/test-course/purchase")),
        params: { slug: "test-course" },
        pattern: "/courses/:slug/purchase",
      })
    );
  });

  // A student blocked by country is still enrolled, so they reach this page.
  it("on the welcome page", async () => {
    testDb
      .insert(schema.enrollments)
      .values({ userId: base.user.id, courseId: base.course.id })
      .run();

    expectOutlineOnly(
      await welcomeLoader({
        ...(await requestAs(base.user.id, "/courses/test-course/welcome")),
        params: { slug: "test-course" },
        pattern: "/courses/:slug/welcome",
      })
    );
  });
});
