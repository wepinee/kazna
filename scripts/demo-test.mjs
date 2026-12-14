import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  channel: process.platform === "win32" ? "msedge" : "chrome",
  headless: true,
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(60000);
  page.on("pageerror", (e) => console.error(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text().slice(0, 160));
  });
  await page.goto("http://127.0.0.1:5173/");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const switchTo = (index) =>
    page.getByLabel("Участник").selectOption({ index });
  await button("Исполнить").waitFor();
  assert(await button("Исполнить").isDisabled());
  await switchTo(1);
  await button("Подписать").click();
  await page.getByText("Можно исполнить").waitFor();
  await button("Отозвать").click();
  await page.getByText("Сбор подписей").waitFor();
  assert(await button("Исполнить").isDisabled());
  await button("Подписать").click();
  await button("Исполнить").click();
  await page.getByText("Исполнена", { exact: true }).waitFor();
  assert.match(await page.locator("h1").innerText(), /0.8/);
  await button("История").click();
  await page.getByText(/Отзыв подписи №1/).waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  console.log("Demo passed");
} finally {
  await browser.close();
}
