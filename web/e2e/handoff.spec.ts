import { expect, test, type Page } from "@playwright/test";

/** The website sends a link over in the address. Any page can do that, so nothing may be requested before the reader agrees. */
const asked = (page: Page) => {
  const urls: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/api/probe")) urls.push(request.url()); });
  return urls;
};
const LINK = "http://127.0.0.1:9/video.mp4"; // refused by the server's address check, so no test leaves the computer

test("a link from another page waits for a click", async ({ page }) => {
  const requests = asked(page);
  await page.goto(`/#link=${encodeURIComponent(LINK)}`);
  await expect(page.getByText("Another page sent you here with")).toBeVisible();
  await expect(page.getByRole("textbox").first()).toHaveValue(LINK);
  await expect(page).toHaveURL(/\/$/);
  await page.waitForTimeout(1500);
  expect(requests).toEqual([]);
  await page.getByRole("button", { name: "Read this link" }).click();
  await expect.poll(() => requests.length).toBe(1);
});

for (const [name, hash] of [["a script", "javascript:alert(1)"], ["a file", "file:///C:/Windows/win.ini"], ["plain text", "hello"], ["a very long text", `https://example.com/${"a".repeat(9000)}`]]) {
  test(`${name} in the address is ignored`, async ({ page }) => {
    const requests = asked(page);
    await page.goto(`/#link=${encodeURIComponent(hash)}`);
    await expect(page.getByRole("textbox").first()).toHaveValue("");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText("Another page sent you here with")).toHaveCount(0);
    expect(requests).toEqual([]);
  });
}

test("a damaged address is ignored", async ({ page }) => {
  await page.goto("/#link=%E0%A4%A");
  await expect(page.getByRole("textbox").first()).toHaveValue("");
});
