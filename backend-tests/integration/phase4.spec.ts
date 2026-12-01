import { test, expect, webkit, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
const directory = "reports/phase4/screenshots",
  pilot = "neet-2026-re_examination-f0fb167f17ed52b7";
const password = process.env.NEET_TEST_PASSWORD!;
const viewports = [
  [320, 568],
  [390, 844],
  [412, 915],
  [768, 1024],
  [1024, 768],
  [1440, 900],
];
async function capture(page: Page, name: string) {
  await mkdir(directory, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: directory + "/" + name + ".png",
    animations: "disabled",
  });
}
async function register(page: Page) {
  const email = "medora-" + randomUUID() + "@example.test";
  expect(
    (
      await page.request.post("/api/auth/register", {
        data: { email, password, name: "Ananya Shah" },
      })
    ).ok(),
  ).toBe(true);
  return email;
}
test("student workspace, scientific sources, practice, timed paper and results across six viewports", async ({
  page,
}) => {
  test.setTimeout(240000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/overview");
  await expect(
    page.getByRole("heading", { name: "Welcome back" }),
  ).toBeVisible();
  const email = await register(page);
  await page.request.post("/api/auth/logout");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL("**/overview");
  await expect(
    page.getByRole("heading", { name: "Welcome back, Ananya" }),
  ).toBeVisible();
  await capture(page, "desktop-dashboard");
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  await writeFile(
    "reports/phase4/axe-dashboard.json",
    JSON.stringify(
      audit.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        description: v.description,
        nodes: v.nodes.map((n) => n.target),
      })),
      null,
      2,
    ),
  );
  for (const [width, height] of viewports) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    if (width === 390) {
      await capture(page, "mobile-dashboard");
      await page
        .getByRole("navigation", { name: "Mobile destinations" })
        .getByRole("link", { name: "Practice" })
        .click();
      await expect(
        page.getByRole("heading", { name: "Configure practice" }),
      ).toBeVisible();
      await capture(page, "mobile-practice-centre");
      await page.goto("/settings");
      await expect(
        page.getByRole("heading", { name: "Study profile" }),
      ).toBeVisible();
      await capture(page, "mobile-profile");
      await page.goto("/overview");
      await expect(
        page.getByRole("heading", { name: "Welcome back, Ananya" }),
      ).toBeVisible();
    }
  }
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Switch theme" })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Switch theme" })
    .click();
  await page.goto("/archive");
  await expect(page.getByText("36 examination sessions")).toBeVisible();
  await expect(page.getByRole("combobox")).toHaveCount(3);
  await expect(
    page.getByRole("combobox", { name: "Session", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Subject", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Year", { exact: true }).selectOption("2026");
  await page
    .locator(".paper")
    .first()
    .getByRole("link", { name: "Browse", exact: true })
    .click();
  await expect(page.locator(".question-row").first()).toBeVisible();
  await capture(page, "desktop-question-library");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByLabel("Search question text").fill("galvanometer");
  const searchResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      url.pathname === "/api/questions" &&
      url.searchParams.get("q") === "galvanometer" &&
      response.ok()
    );
  });
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const filtered = await (await searchResponse).json();
  expect(filtered.total).toBeGreaterThan(0);
  expect(filtered.total).toBeLessThan(6547);
  await expect(page.locator(".question-title").first()).toBeVisible();
  for (const num of ["001", "004", "007"]) {
    const qid = pilot + "-" + num;
    const res = await page.request.post("/api/practice", {
      data: { qid, limit: 1 },
    });
    expect(res.status()).toBe(201);
    const sid = (await res.json()).id;
    const fixture = (
      await (await page.request.get("/api/practice/" + sid)).json()
    ).questions[0];
    await page.goto("/practice/" + sid);
    await expect(
      page.getByRole("img", { name: /^Question image 1,/ }),
    ).toBeVisible();
    if (num === "001") {
      expect(fixture.render.mode).toBe("image-first");
      expect(fixture.render.text).toBeNull();
      expect(
        fixture.render.figures.some(
          (a: { kind: string }) => a.kind === "equation",
        ),
      ).toBe(true);
    }
    if (num === "007")
      await expect(
        page.getByRole("img", { name: /^Question image 2,/ }),
      ).toBeVisible();
    if (num === "004") {
      for (const option of ["A", "B", "C", "D"]) {
        await expect(
          page.getByRole("img", {
            name: new RegExp("^Option " + option + ","),
          }),
        ).toBeVisible();
      }
      await page
        .getByRole("button", { name: "Enlarge Question image 1", exact: true })
        .click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await capture(page, "desktop-question-practice");
      await page.setViewportSize({ width: 390, height: 844 });
      await capture(page, "mobile-question");
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByRole("button", { name: "Bookmark", exact: true }).click();
      await expect(
        page.getByRole("button", { name: "Remove bookmark" }),
      ).toBeVisible();
      await page.getByRole("radio", { name: "Option A" }).check();
      await page.getByRole("button", { name: "Check answer" }).click();
      await expect(
        page.getByRole("heading", { name: "Explanation" }),
      ).toBeVisible();
    }
    await page.getByRole("button", { name: "End practice" }).click();
    await expect(page.getByRole("status")).toHaveText("Practice complete.");
  }
  await page.goto("/mocks");
  await expect(page.getByText("Require official answer keys")).toHaveCount(0);
  await expect(
    page.getByText(/Use my open mistakes|Examination instructions/),
  ).toHaveCount(0);
  const subject = page.getByLabel("Subject selection");
  const count = page.getByLabel("Question count");
  const duration = page.getByLabel("Duration (minutes)");
  await expect(subject).toHaveValue("standard");
  await expect(page.getByText("6,484 scorable questions")).toBeVisible();
  await expect(count).toHaveValue("180");
  await expect(duration).toHaveValue("180");
  for (const [name, questions] of [
    ["Physics", "45"],
    ["Chemistry", "45"],
    ["Biology", "90"],
  ]) {
    await subject.selectOption(name);
    await expect(count).toHaveValue(questions);
    await expect(duration).toHaveValue(questions);
  }
  await subject.selectOption("Physics");
  const tax = await (await page.request.get("/api/catalog/taxonomy")).json();
  const curriculum = tax.topics.find(
    (item: { id: string }) => item.id === "p19-01",
  );
  const chapter = await (
    await page.request.get("/api/examinations/availability", {
      params: {
        pool: "practice-ready",
        chapterId: curriculum.chapterId,
        subject: "Physics",
      },
    })
  ).json();
  await page
    .getByLabel("Chapter", { exact: true })
    .selectOption(curriculum.chapterId);
  await expect(count).toHaveValue(String(chapter.available));
  await expect(duration).toHaveValue(String(chapter.available));
  const topic = await (
    await page.request.get("/api/examinations/availability", {
      params: {
        pool: "practice-ready",
        chapterId: curriculum.chapterId,
        topicId: curriculum.id,
        subject: "Physics",
      },
    })
  ).json();
  await page.getByLabel("Topic", { exact: true }).selectOption(curriculum.id);
  await expect(count).toHaveValue(String(topic.available));
  await expect(count).toHaveAttribute("max", String(topic.available));
  await expect(duration).toHaveValue(String(topic.available));
  await subject.selectOption("");
  await count.fill("3");
  const start = page.getByRole("button", { name: "Start examination" });
  await expect(start).toBeEnabled();
  await capture(page, "desktop-mock-generator");
  await start.click();
  await page.waitForURL("**/exam/*");
  await expect(page.getByRole("radio", { name: "Option A" })).toBeVisible();
  await page.getByRole("radio", { name: "Option A" }).click();
  await expect(
    page.getByRole("heading", { name: "Question 2 / 3" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Previous", exact: true }).click();
  await page
    .getByRole("button", { name: "Mark for review", exact: true })
    .click();
  await page.reload();
  await expect(page.getByRole("radio", { name: "Option A" })).toBeChecked();
  await capture(page, "desktop-examination");
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, "mobile-examination");
  await page
    .getByRole("button", { name: "Question palette", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Submit examination", exact: true })
    .click();
  await page.getByRole("button", { name: "Confirm submission" }).click();
  await page.waitForURL("**/results/*");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(
    page.getByRole("heading", { name: "Answer review" }),
  ).toBeVisible();
  await capture(page, "desktop-results");
  expect(errors).toEqual([]);
});
test("difficulty uses available matches for the count, maximum and time", async ({
  page,
}) => {
  await register(page);
  await page.goto("/mocks");
  const difficulty = page.getByLabel("Difficulty", { exact: true });
  const subject = page.getByLabel("Subject selection", { exact: true });
  const count = page.getByLabel("Question count");
  const duration = page.getByLabel("Duration (minutes)");
  await expect(count).toHaveValue("180");
  const available = await (
    await page.request.get(
      "/api/examinations/availability?pool=practice-ready&difficulty=hard",
    )
  ).json();
  await difficulty.selectOption("hard");
  const matching = String(available.distinctFamilies);
  await expect(count).toHaveValue(matching);
  await expect(count).toHaveAttribute("max", matching);
  await expect(duration).toHaveValue(matching);
  await expect(
    page.getByRole("button", { name: "Start examination" }),
  ).toBeEnabled();
  await count.fill("2");
  await expect(duration).toHaveValue("2");
  await subject.selectOption("Biology");
  const biology = await (
    await page.request.get(
      "/api/examinations/availability?pool=practice-ready&difficulty=hard&subject=Biology",
    )
  ).json();
  await expect(difficulty).toHaveValue("hard");
  await expect(count).toHaveValue(String(biology.distinctFamilies));
  await expect(duration).toHaveValue(String(biology.distinctFamilies));
  await subject.selectOption("Physics");
  await expect(count).toHaveValue("0");
  await expect(
    page.getByRole("button", { name: "Start examination" }),
  ).toBeDisabled();
  await expect(
    page.getByText("No scorable questions match these selections."),
  ).toBeVisible();
  await difficulty.selectOption("");
  await expect(count).toHaveValue("45");
  await expect(duration).toHaveValue("45");
});

test("administrator review and student permission boundary", async ({
  page,
}) => {
  await register(page);
  await page.goto("/admin");
  await expect(
    page.getByRole("heading", { name: "Page unavailable" }),
  ).toBeVisible();
  await page.request.post("/api/auth/logout");
  expect(
    (
      await page.request.post("/api/auth/login", {
        data: { email: "administrator@example.test", password },
      })
    ).ok(),
  ).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/admin");
  await expect(
    page.getByRole("link", { name: /Review →/ }).first(),
  ).toBeVisible();
  await capture(page, "administrator-dashboard");
  await page
    .getByRole("link", { name: /Review →/ })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Structured record" }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: /Original question 1,/ }).first(),
  ).toBeVisible();
  await capture(page, "administrator-question-review");
  await page.goto("/admin/review/" + pilot + "-048");
  await expect(
    page.getByRole("heading", { name: "Structured record" }),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: /^Original question 1,/ }),
  ).toBeVisible();
});
test("downloaded practice, offline response replay and public cache boundary", async ({
  page,
  context,
}) => {
  await register(page);
  const res = await page.request.post("/api/practice", {
    data: { qid: pilot + "-001", limit: 1 },
  });
  const sid = (await res.json()).id;
  await page.goto("/practice/" + sid);
  await page.getByRole("button", { name: "Save for offline practice" }).click();
  await expect(
    page.getByText("Practice materials saved on this device."),
  ).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  const manifest = await (
    await page.request.get("/manifest.webmanifest")
  ).json();
  expect(manifest.display).toBe("standalone");
  expect(
    manifest.icons.some((i: { purpose: string }) => i.purpose === "maskable"),
  ).toBe(true);
  await context.setOffline(true);
  await page.goto("/offline.html");
  await page.getByRole("button", { name: /Physics/ }).click();
  await page.getByRole("radio").first().check();
  await expect(page.getByRole("status")).toHaveText("Saved on this device.");
  await context.setOffline(false);
  await page.goto("/overview");
  await expect
    .poll(
      async () =>
        (await (await page.request.get("/api/practice/" + sid)).json()).choices
          .length,
    )
    .toBe(1);
  const cached = await page.evaluate(async () => {
    const c = await caches.open("medora-public-v2");
    return (await c.keys()).map((r) => new URL(r.url).pathname);
  });
  expect(cached.sort()).toEqual([
    "/brand/icon-192.png",
    "/offline.html",
    "/offline.js",
  ]);
});
test("WebKit mobile navigation and keyboard-accessible sign in", async ({
  baseURL,
}) => {
  const browser = await webkit.launch();
  try {
    const page = await browser.newPage({
      baseURL,
      ignoreHTTPSErrors: true,
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      extraHTTPHeaders: { Origin: baseURL! },
    });
    await page.goto("/");
    await page.getByLabel("Email address").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Password", { exact: true })).toBeFocused();
    await register(page);
    await page.goto("/overview");
    await expect(
      page.getByRole("heading", { name: "Welcome back, Ananya" }),
    ).toBeVisible();
    await page
      .getByRole("navigation", { name: "Mobile destinations" })
      .getByRole("link", { name: "Profile" })
      .click();
    await expect(
      page.getByRole("heading", { name: "Study profile" }),
    ).toBeVisible();
    await page.goto("/mocks?count=2");
    await page.getByRole("button", { name: "Start examination" }).tap();
    await expect(
      page.getByRole("heading", { name: "Question 1 / 2" }),
    ).toBeVisible();
    await page.goBack();
    const exit = page.getByRole("dialog", { name: "Exit test?" });
    await expect(exit).toBeVisible();
    await exit.getByRole("button", { name: "Exit without saving" }).tap();
    await expect(page).toHaveURL("/mocks?count=2");
  } finally {
    await browser.close();
  }
});

test("student self-registration, onboarding, timed practice, notes, history and analytics", async ({
  page,
}) => {
  test.setTimeout(65000);
  await page.goto("/");
  await page
    .getByRole("button", { name: "Create an account", exact: true })
    .click();
  await page.getByLabel("Name", { exact: true }).fill("Ananya Shah");
  await page
    .getByLabel("Email address")
    .fill("signup-" + randomUUID() + "@example.test");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await expect(page.getByLabel("Invitation code")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Set up your study plan" }),
  ).toBeVisible();
  await page.getByLabel("Target score", { exact: true }).fill("600");
  await page.getByRole("button", { name: "Save & continue" }).click();
  await expect(page.getByText("600 / 720")).toBeVisible();
  await expect(page.getByRole("link", { name: "Study Planner" })).toHaveCount(
    0,
  );
  expect((await page.request.get("/planner")).status()).toBe(404);
  await page.goto("/practice");
  await page
    .getByRole("combobox", { name: "Practice mode" })
    .selectOption({ label: "Timed practice" });
  const count = page.getByLabel("Number of questions");
  await expect(count).toHaveValue("180");
  await expect(page.getByLabel("Time limit (minutes)")).toHaveValue("180");
  await count.clear();
  await expect(count).toHaveValue("");
  await expect(page.getByLabel("Time limit (minutes)")).toHaveValue("");
  await count.pressSequentially("1");
  await expect(count).toHaveValue("1");
  await expect(page.getByLabel("Time limit (minutes)")).toHaveValue("1");
  await page.getByRole("button", { name: "Start practice" }).click();
  await expect(page.getByRole("radio", { name: "Option B" })).toBeVisible();
  const playerPath = new URL(page.url()).pathname;
  await page.getByRole("radio", { name: "Option B" }).check();
  await page.getByRole("button", { name: "Check answer" }).click();
  await expect(
    page.getByRole("heading", { name: "Explanation" }),
  ).toBeVisible();
  await page.getByText("Personal note", { exact: true }).click();
  await page
    .getByRole("textbox", { name: "Personal note" })
    .fill("Revisit this question tomorrow.");
  await page.getByRole("button", { name: "Save note" }).click();
  await page.getByRole("button", { name: "End practice" }).click();
  await expect(page.getByRole("status")).toHaveText("Practice complete.");
  await page
    .getByRole("link", { name: "Practice History", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Practice History" }),
  ).toBeVisible();
  const history = page.getByRole("region", { name: "Practice sessions" });
  await expect(
    history.getByText("Timed practice", { exact: true }),
  ).toBeVisible();
  await expect(history.getByText("1 of 1 answered")).toBeVisible();
  await expect(history.getByText("Completed", { exact: true })).toBeVisible();
  await history.getByRole("link", { name: "Review session" }).click();
  await expect(page).toHaveURL(playerPath + "/analytics");
  await expect(
    page.getByRole("heading", { name: "Practice analytics" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Subject performance" }),
  ).toBeVisible();
  await expect(page.getByText("1 / 1", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: /Question 1 ·/ }).click();
  await expect(page.getByText("Selected option B")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Explanation" }),
  ).toBeVisible();
  await expect(page.getByRole("radio")).toHaveCount(0);
  await page.goto("/analytics");
  await expect(
    page.getByRole("heading", { name: "Accuracy over time" }),
  ).toBeVisible();
  await page.goto("/downloads");
  await expect(
    page.getByRole("link", { name: "Open saved practice" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: /Install/ })).toHaveCount(0);
  await page.goto("/practice/unknown-session");
  await expect(page.locator("main").getByRole("alert")).toContainText(
    "Resource unavailable",
  );
});
test("a past paper opens at its full length and scores only reliable archived items", async ({
  page,
}) => {
  await register(page);
  const api = page.request;
  const sessions = await (await api.get("/api/catalog/sessions")).json();
  const paper = sessions.find(
    (row: { year: number; session: string }) =>
      row.year === 2026 && row.session === "re_examination",
  );
  const base = "/api/catalog/papers/" + paper._id;
  const practice = await api.post(base + "/practice");
  expect(practice.status()).toBe(201);
  expect((await practice.json()).count).toBe(180);
  const earlier = sessions.find(
    (row: { year: number; session: string }) =>
      row.year === 2023 && row.session === "main",
  );
  const earlierPractice = await api.post(
    "/api/catalog/papers/" + earlier._id + "/practice",
  );
  expect((await earlierPractice.json()).count).toBe(200);

  await page.goto("/mocks?paperId=" + paper._id + "&count=180");
  await expect(page).toHaveURL(/\/archive\?paperId=/);
  await expect(page.getByRole("combobox", { name: "Year" })).toHaveCount(0);
  await expect(
    page.getByText(/mock-eligible|check exam eligibility/i),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Start full paper" }).click();
  await expect(
    page.getByRole("heading", { name: "Question 1 / 180" }),
  ).toBeVisible();
  const attemptId = page.url().split("/").at(-1)!;
  const attemptPath = "/api/attempts/" + attemptId;
  const sameAttempt = await (await api.post(base + "/attempt")).json();
  expect(sameAttempt.id).toBe(attemptId);
  const attempt = await (await api.get(attemptPath)).json();
  expect(attempt.questions.map((q: { number: number }) => q.number)).toEqual(
    Array.from({ length: 180 }, (_, i) => i + 1),
  );
  expect(JSON.stringify(attempt)).not.toContain("acceptedOptions");
  const disputed = attempt.questions.find(
    (q: { id: string }) => q.id === pilot + "-039",
  );
  expect(disputed.unscored).toBe(true);
  const available = attempt.questions.filter(
    (q: { unscored?: boolean }) => !q.unscored,
  ).length;
  expect(available).toBeLessThan(180);
  expect(available).toBeGreaterThan(0);
  expect(
    (
      await api.put(attemptPath + "/responses/" + attempt.questions[0].id, {
        data: { choice: "A" },
      })
    ).ok(),
  ).toBe(true);
  expect((await api.post(attemptPath + "/submit")).ok()).toBe(true);
  const result = await (await api.get(attemptPath + "/results")).json();
  expect(result.maximum).toBe(available * 4);
  expect(
    result.explanations.find(
      (q: { questionId: string }) => q.questionId === disputed.id,
    ).acceptedOptions,
  ).toEqual([]);
  expect(await (await api.get("/api/analytics/scores")).json()).toEqual([]);
  expect(
    await (await api.get("/api/analytics/dashboard")).json(),
  ).toMatchObject({
    examCount: 0,
    attempted: 0,
    studyTimeSeconds: 0,
    openMistakes: 0,
  });
  await page.goto("/results/" + attemptId);
  await expect(
    page.getByRole("heading", { name: "Examination results" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "The score covers questions with a reliable prompt and answer key.",
    ),
  ).toBeVisible();

  const archive = "/archive?paperId=" + paper._id;
  await page.goto(archive);
  const subject = page.getByRole("combobox", { name: "Subject", exact: true });
  await subject.selectOption("Physics");
  await expect(page.getByText(/45 Physics questions/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Practise full paper" }),
  ).toHaveCount(0);
  await page.getByRole("link", { name: "Browse", exact: true }).click();
  await expect(page).toHaveURL(/subject=Physics/);
  await expect(page.getByText("45 questions", { exact: true })).toBeVisible();
  expect(await page.locator(".question-row .pill").allTextContents()).toEqual(
    Array(12).fill("Physics"),
  );

  await page.goto(archive);
  await subject.selectOption("Physics");
  await page.getByRole("button", { name: "Start Physics section" }).click();
  await expect(
    page.getByRole("heading", { name: "Question 1 / 45" }),
  ).toBeVisible();
  const physicsId = page.url().split("/").at(-1)!;
  const physics = await (await api.get("/api/attempts/" + physicsId)).json();
  expect(physics.questions.map((q: { subject: string }) => q.subject)).toEqual(
    Array(45).fill("Physics"),
  );
  const resumed = await (
    await api.post(base + "/attempt?subject=Physics")
  ).json();
  expect(resumed.id).toBe(physicsId);
  expect((await api.post(base + "/attempt?subject=Chemistry")).status()).toBe(
    423,
  );
  expect((await api.post(base + "/attempt?subject=History")).status()).toBe(
    400,
  );
});

test("Back offers save, discard, and continue during a mock examination", async ({
  page,
}) => {
  await register(page);
  await page.goto("/mocks?count=2");
  await page.getByRole("button", { name: "Start examination" }).click();
  await expect(
    page.getByRole("heading", { name: "Question 1 / 2" }),
  ).toBeVisible();
  const path = new URL(page.url()).pathname;
  const attemptUrl = "/api" + path.replace("/exam/", "/attempts/");
  const initial = await (await page.request.get(attemptUrl)).json();

  await page.route(
    "**" + attemptUrl + "/responses/" + initial.questions[0].id,
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: { message: "Try again." } },
      }),
    { times: 1 },
  );
  const firstAnswer = page.getByRole("radio", { name: "Option A" });
  await firstAnswer.click();
  await expect(page.getByRole("status")).toContainText(
    "Select again to retry.",
  );
  await expect(
    page.getByRole("heading", { name: "Question 1 / 2" }),
  ).toBeVisible();
  await firstAnswer.click();
  await expect(
    page.getByRole("heading", { name: "Question 2 / 2" }),
  ).toBeFocused();
  await page.goBack();
  const dialog = page.getByRole("dialog", { name: "Exit test?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Continue test" }).click();
  await expect(page).toHaveURL(path);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await dialog.getByRole("button", { name: "Save and exit" }).click();
  await expect(page).toHaveURL("/mocks?count=2");
  const saved = await (await page.request.get(attemptUrl)).json();
  expect(saved).toMatchObject({
    status: "active",
    deadline: initial.deadline,
    choices: [{ questionId: initial.questions[0].id, choice: "A" }],
  });
  expect(
    await (await page.request.get("/api/analytics/scores")).json(),
  ).toEqual([]);

  await page.getByRole("link", { name: "Resume examination" }).click();
  await expect(
    page.getByRole("heading", { name: "Question 2 / 2" }),
  ).toBeVisible();
  await page.getByRole("radio", { name: "Option B" }).click();
  await expect(page.getByRole("status")).toHaveText("Response saved.");
  await expect(
    page.getByRole("heading", { name: "Question 2 / 2" }),
  ).toBeVisible();
  expect(
    await (await page.request.get("/api/questions?activity=attempted")).json(),
  ).toMatchObject({ total: 2 });
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await dialog.getByRole("button", { name: "Exit without saving" }).click();
  await expect(page).toHaveURL("/mocks?count=2");
  expect((await page.request.get(attemptUrl)).status()).toBe(404);
  expect((await page.request.post(attemptUrl + "/submit")).status()).toBe(404);
  expect((await page.request.post(attemptUrl + "/discard")).ok()).toBe(true);
  expect(
    await (await page.request.get("/api/questions?activity=attempted")).json(),
  ).toMatchObject({ total: 0 });
  expect(
    await (await page.request.get("/api/analytics/scores")).json(),
  ).toEqual([]);
  await expect(
    page.getByRole("button", { name: "Start examination" }),
  ).toBeEnabled();
});

test("question bank shows the curriculum and preview for image questions without source controls", async ({
  page,
}) => {
  await register(page);
  await page.goto("/library?qid=" + pilot + "-001&source=Generated");
  await expect(
    page.getByText("Alternating Current · AC circuits and machines"),
  ).toBeVisible();
  await expect(page.getByText("Class 12", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: /Physics question 1 · View image/ })
    .click();
  await expect(
    page.getByRole("img", { name: /Question image 1,/ }),
  ).toBeVisible();
  await expect(
    page.getByText(/Source pages|Original source question/),
  ).toHaveCount(0);
  await page.getByText("Filters", { exact: true }).click();
  await expect(
    page.getByRole("combobox", { name: "Source", exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("combobox", { name: "Subject", exact: true })
    .selectOption("Physics");
  await page
    .getByRole("combobox", { name: "Class", exact: true })
    .selectOption("12");
  const chapter = page.getByRole("combobox", { name: "Chapter", exact: true });
  await expect(
    chapter.locator("option", { hasText: "Alternating Current" }),
  ).toHaveCount(1);
  await expect(
    chapter.locator("option", { hasText: "Animal Kingdom" }),
  ).toHaveCount(0);
  await chapter.selectOption({ label: "Alternating Current" });
  await expect(
    page.getByText("Alternating Current · AC circuits and machines"),
  ).toBeVisible();

  await page.goto("/library?qid=" + pilot + "-039");
  await expect(
    page.getByRole("button", { name: /Physics question 39 · Unavailable/ }),
  ).toBeVisible();
  await expect(page.getByText(/pending review|awaiting review/i)).toHaveCount(
    0,
  );
});

test("filters close over the mobile navigation and a practice question starts or links to the active exam", async ({
  page,
}) => {
  await register(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const question = "/library?qid=" + pilot + "-004";
  await page.goto(question);
  const filters = page.getByRole("button", { name: "Filters", exact: true });
  await filters.click();
  const dialog = page.getByRole("dialog", { name: "Filter questions" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close filters" }).click();
  await expect(dialog).toHaveCount(0);
  await filters.click();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await filters.click();
  await dialog.getByRole("button", { name: "Apply filters" }).click();
  await expect(dialog).toHaveCount(0);

  const open = page.getByRole("button", {
    name: /Physics question 4 · View image/,
  });
  await open.click();
  await page.getByRole("button", { name: "Practise this question" }).click();
  await expect(
    page.getByRole("heading", { name: "Question 1 / 1" }),
  ).toBeVisible();
  await page.getByRole("radio", { name: "Option A" }).check();
  await page.getByRole("button", { name: "Check answer" }).click();
  await expect(
    page.getByRole("heading", { name: "Explanation" }),
  ).toBeVisible();
  await page.goto("/overview");
  await expect(
    page
      .locator(".metrics > div")
      .filter({ hasText: "Mock questions answered" })
      .locator("b"),
  ).toHaveText("0");
  const papers = await (await page.request.get("/api/catalog/sessions")).json();
  const paper = papers.find(
    (p: { year: number; session: string }) =>
      p.year === 2026 && p.session === "re_examination",
  );
  const exam = await (
    await page.request.post(
      "/api/catalog/papers/" + paper._id + "/attempt?subject=Physics",
    )
  ).json();
  await page.goto(question);
  await open.click();
  await page.getByRole("button", { name: "Practise this question" }).click();
  await expect(
    page.getByRole("link", { name: "Resume examination" }),
  ).toHaveAttribute("href", "/exam/" + exam.id);
});

test("practice defaults to the matching unanswered pool and can navigate a large session", async ({
  page,
}) => {
  await register(page);
  const first = await (
    await page.request.post("/api/practice", {
      data: { qid: pilot + "-004", limit: 1 },
    })
  ).json();
  await page.request.post(
    "/api/practice/" + first.id + "/questions/" + pilot + "-004/response",
    { data: { choice: "A" } },
  );
  const papers = await (await page.request.get("/api/catalog/sessions")).json();
  const paper = papers.find(
    (p: { year: number; session: string }) =>
      p.year === 2026 && p.session === "re_examination",
  );
  const all = (
    await (
      await page.request.get("/api/practice/availability?paperId=" + paper._id)
    ).json()
  ).available;
  const physics = (
    await (
      await page.request.get(
        "/api/practice/availability?paperId=" + paper._id + "&subject=Physics",
      )
    ).json()
  ).available;
  await page.goto("/practice?paperId=" + paper._id);
  const count = page.getByRole("spinbutton", { name: "Number of questions" });
  await expect(count).toHaveValue(String(all));
  await expect(count).toHaveAttribute("max", String(all));
  await page
    .getByRole("combobox", { name: "Subject", exact: true })
    .selectOption("Physics");
  await expect(count).toHaveValue(String(physics));
  await expect(count).toHaveAttribute("max", String(physics));
  await count.fill("1");
  await expect(count).toHaveValue("1");
  await page
    .getByRole("combobox", { name: "Subject", exact: true })
    .selectOption("");
  await expect(count).toHaveValue(String(all));
  await page.getByRole("button", { name: "Start practice" }).click();
  await expect(
    page.getByRole("heading", { name: "Question 1 / " + all }),
  ).toBeVisible();
  const id = page.url().split("/").at(-1)!;
  const data = await (await page.request.get("/api/practice/" + id)).json();
  expect(data.mode).toBe("mixed");
  expect(data.deadline).toBeUndefined();
  expect(data.navigation).toHaveLength(all);
  expect(data.navigation.map((q: { id: string }) => q.id)).not.toContain(
    pilot + "-004",
  );
  expect(data.questions).toHaveLength(100);
  await page.getByRole("spinbutton", { name: "Question number" }).fill("101");
  await page.getByRole("button", { name: "Go to question" }).click();
  await expect(
    page.getByRole("heading", { name: "Question 101 / " + all }),
  ).toBeVisible();
  await page.getByRole("radio", { name: "Option A" }).check();
  await page.getByRole("button", { name: "Check answer" }).click();
  await expect(
    page.getByRole("heading", { name: "Explanation" }),
  ).toBeVisible();
});

test("practice mode and filters recalculate the question maximum", async ({
  page,
}) => {
  await register(page);
  const api = page.request;
  const qid = pilot + "-004";
  const answerPractice = async (choice: string) => {
    const session = await (
      await api.post("/api/practice", { data: { qid, limit: 1 } })
    ).json();
    const path = "/api/practice/" + session.id + "/questions/" + qid;
    const response = await api.post(path + "/response", { data: { choice } });
    expect(response.ok()).toBe(true);
    return { path, correct: (await response.json()).correct };
  };
  const first = await answerPractice("A");
  if (first.correct) {
    const { acceptedOptions } = await (
      await api.get(first.path + "/explanation")
    ).json();
    const wrong = ["A", "B", "C", "D"].find(
      (choice) => !acceptedOptions.includes(choice),
    )!;
    expect((await answerPractice(wrong)).correct).toBe(false);
  } else expect(first.correct).toBe(false);

  await page.goto("/practice");
  const mode = page.getByRole("combobox", {
    name: "Practice mode",
    exact: true,
  });
  const time = page.getByLabel("Time limit (minutes)");
  const count = page.getByLabel("Number of questions");
  const start = page.getByRole("button", { name: "Start practice" });
  const subject = page.getByLabel("Subject", { exact: true });
  const difficulty = page.getByLabel("Difficulty", { exact: true });
  await expect(mode.locator("option")).toHaveText([
    "Mixed practice",
    "Timed practice",
    "Mistake revision",
  ]);
  await expect(count).toHaveValue("180");
  await expect(time).toHaveCount(0);
  await mode.selectOption("timed");
  await difficulty.selectOption("hard");
  const hard = await (
    await api.get("/api/practice/availability?mode=timed&difficulty=hard")
  ).json();
  await expect(count).toHaveValue(String(hard.maxQuestions));
  await expect(count).toHaveAttribute("max", String(hard.maxQuestions));
  await expect(time).toHaveValue(String(hard.maxQuestions));
  await count.fill(String(hard.maxQuestions + 1));
  await expect(start).toBeDisabled();
  await expect(time).toHaveValue("");
  await count.fill("1");
  await expect(start).toBeEnabled();
  await expect(time).toHaveValue("1");

  await difficulty.selectOption("");
  await subject.selectOption("Physics");
  const topicId = "p19-01";
  await page.getByLabel("Topic", { exact: true }).selectOption(topicId);
  const topic = await (
    await api.get(
      "/api/practice/availability?mode=timed&subject=Physics&topicId=" +
        topicId,
    )
  ).json();
  await expect(count).toHaveValue(String(topic.maxQuestions));
  await expect(count).toHaveAttribute("max", String(topic.maxQuestions));
  await expect(time).toHaveValue(String(topic.maxQuestions));
  await mode.selectOption("mixed");
  await expect(count).toHaveValue(String(topic.maxQuestions));
  await expect(time).toHaveCount(0);

  await subject.selectOption("Biology");
  await mode.selectOption("mistakes");
  await expect(count).toHaveValue("0");
  await expect(start).toBeDisabled();
  await subject.selectOption("Physics");
  await expect(count).toHaveValue("1");
  await expect(count).toHaveAttribute("max", "1");
  await expect(time).toHaveCount(0);
  await start.click();
  await page.waitForURL("**/practice/*");
  const path = new URL(page.url()).pathname;
  const session = await (await api.get("/api" + path)).json();
  expect(session).toMatchObject({ mode: "mistakes", questions: [{ id: qid }] });
  expect(session.deadline).toBeUndefined();
  await page.getByRole("link", { name: "Practice History" }).click();
  const row = page
    .locator(".practice-history-row")
    .filter({ hasText: "Mistake revision" });
  await row.getByRole("link", { name: "Resume practice" }).click();
  await expect(page).toHaveURL(path);
});

test("personal history filters, revision and notes stay scoped to the signed-in student", async ({
  page,
}) => {
  await register(page);
  const api = page.request,
    qid = pilot + "-004";
  expect((await api.put("/api/bookmarks/" + qid)).ok()).toBe(true);
  expect(
    (
      await api.patch("/api/journal/" + qid, {
        data: {
          note: "Check original graph",
          due: "2026-11-01",
          category: "Concept gap",
        },
      })
    ).ok(),
  ).toBe(true);
  expect(
    (
      await (
        await api.get("/api/learning/notebook/bookmarks?subject=Physics")
      ).json()
    ).total,
  ).toBe(1);
  expect(
    (
      await (
        await api.get("/api/learning/notebook/bookmarks?subject=Chemistry")
      ).json()
    ).total,
  ).toBe(0);
  await page.goto("/revision");
  await expect(page.getByRole("heading", { name: "1 question" })).toBeVisible();
  await page.locator(".question-title").click();
  await page.getByRole("button", { name: "Mark as understood" }).click();
  await expect(page.getByText(/· Understood/)).toBeVisible();
  expect(
    (
      await (
        await api.get("/api/learning/notebook/revision?status=Understood")
      ).json()
    ).total,
  ).toBe(1);
  await api.post("/api/auth/logout");
  await register(page);
  expect(
    (await (await api.get("/api/learning/notebook/revision")).json()).total,
  ).toBe(0);
  expect(await (await api.get("/api/journal/" + qid)).json()).toEqual({});
});
test("mobile scientific layout, labelled controls and dark theme accessibility scans", async ({
  page,
}) => {
  test.setTimeout(90000);
  await register(page);
  await mkdir("reports/phase4", { recursive: true });
  const scans: Record<string, unknown> = {};
  for (const [path, ready] of [
    ["/library", "Question Bank"],
    ["/settings", "Study profile"],
    ["/practice", "Configure practice"],
    ["/mocks", "Paper blueprint"],
  ]) {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: ready, exact: true }),
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      )
      .toBe(true);
    const audit = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    scans[path] = audit.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      targets: v.nodes.map((n) => n.target),
    }));
  }
  await page.goto("/settings");
  await page
    .locator("main")
    .getByRole("button", { name: "Switch theme" })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const dark = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  scans.dark = dark.violations.map((v) => ({
    id: v.id,
    targets: v.nodes.map((n) => n.target),
  }));
  await writeFile(
    "reports/phase4/axe-mobile.json",
    JSON.stringify(scans, null, 2),
  );
});
