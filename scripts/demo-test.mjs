import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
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
  await page.goto(
    process.argv.includes("--preview")
      ? "http://127.0.0.1:5174/"
      : "http://127.0.0.1:5173/",
  );
  const button = (name) => page.getByRole("button", { name, exact: true });
  const switchTo = (index) =>
    page.getByLabel("Участник").selectOption({ index });
  await button("Исполнить").waitFor();
  const timer = page.getByRole("timer");
  assert.match(await timer.innerText(), /\d+:\d\d:\d\d/);
  const achievements = page.getByRole("region", { name: "Достижения" });
  const progress = async (n) =>
    achievements.getByText(n + " / 4", { exact: true }).waitFor();
  await progress(1);
  const practice = page.getByRole("region", { name: "Практика" });
  const choose = (name) => practice.getByRole("button", { name }).click();
  const before = await page.locator("h1").innerText();
  await page.setViewportSize({ width: 360, height: 800 });
  await button("Практика").click();
  for (const retry of [true, false]) {
    if (retry) {
      await choose("Провести перевод");
      await practice.getByText(/Осталась только подпись/).waitFor();
    }
    await choose(retry ? "Участник 3" : "Участник 2");
    await choose("Провести перевод");
    await choose("Следующая задача");
    await choose("Монтаж сцены");
    if (retry) {
      await choose("Проверить сумму");
      await practice.getByText(/распределить ещё 0,20 ETH/).waitFor();
      await choose("Звуковое оборудование");
      await choose("Проверить сумму");
      await practice.getByText(/Превышение на 0,24 ETH/).waitFor();
      await choose("Звуковое оборудование");
    }
    await choose("Дизайн афиши");
    await choose("Проверить сумму");
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await choose("Следующая задача");
    if (retry) {
      await choose("Повысить лимит");
      await practice.getByText(/аннулировала открытую заявку/).waitFor();
      await choose("Повторить задачу");
    }
    await choose("Провести платёж");
    await choose("Повысить лимит");
    await choose("Показать результат");
    await practice
      .getByText(retry ? /Ошибок за раунд — 4/ : /с первой попытки/)
      .waitFor();
    if (retry) await choose("Пройти ещё раз");
  }
  await button("Обзор").click();
  await page.setViewportSize({ width: 1280, height: 720 });
  assert.equal(await page.locator("h1").innerText(), before);
  assert.equal(await page.locator(".signers strong").count(), 1);
  await progress(1);
  const plan = page.getByRole("region", { name: "Итог плана" });
  await button("План").click();
  await button("Выбрать все").click();
  await plan.getByText("Останется доступно 0.8 ETH").waitFor();
  assert(await button("Только с кворумом").isDisabled());
  await button("Очистить").click();
  await plan.getByText("Останется доступно 1 ETH").waitFor();
  await button("К заявкам →").click();
  const inbox = button("Ждут меня");
  await inbox.click();
  await page.getByText(/Нет заявок, которым нужна/).waitFor();
  await button("Заявки").click();
  const forecast = page.getByRole("group", { name: "Прогноз перевода" });
  assert.equal(await forecast.getByText("0.8 ETH", { exact: true }).count(), 2);
  const report = page.getByRole("region", { name: "Аналитика расходов" });
  await report.locator("summary").first().click();
  await report.getByText(/Пока нет исполненных переводов/).waitFor();
  assert(await button("Исполнить").isDisabled());
  await switchTo(1);
  await progress(0);
  const notices = page.locator(".notices");
  await notices.locator("summary").click();
  await notices.getByRole("button", { name: /Нужна ваша подпись/ }).click();
  await page.getByText("Шаг 2 из 2").waitFor();
  await button("Заявки").click();
  await inbox.click();
  await button("Подписать").waitFor();
  await button("Заявки").click();
  await button("Подписать").click();
  await page.getByText("Можно исполнить").waitFor();
  await button("План").click();
  await button("Только с кворумом").click();
  await plan.getByText("Останется доступно 0.8 ETH").waitFor();
  await button("Обзор").click();
  await page.getByText("Кто подписал", { exact: true }).click();
  assert.equal(await page.locator(".signers strong").count(), 2);
  await progress(1);
  await button("Отозвать").click();
  await page.getByText("Сбор подписей").waitFor();
  assert.equal(await page.locator(".signers strong").count(), 1);
  await page.getByText("Без подписи · Вы").waitFor();
  await progress(2);
  assert(await button("Исполнить").isDisabled());
  await button("Подписать").click();
  await button("Исполнить").click();
  await page.getByText("Исполнена", { exact: true }).waitFor();
  await button("План").click();
  await page.getByText(/Открытых платежей пока нет/).waitFor();
  await button("Обзор").click();
  await progress(2);
  await button("Команда").click();
  await achievements.getByText("Миссии команды").waitFor();
  await progress(2);
  await button("Мои значки").click();
  assert.match(await page.locator("h1").innerText(), /0.8/);
  await report.locator("summary").first().click();
  await report.getByText("0.2 ETH", { exact: true }).waitFor();
  await report.getByText(/100 %/).click();
  await report.getByText(/Дизайн афиши/).waitFor();
  await button("Аналитика").click();
  const totals = page.locator(".totals strong");
  await totals.first().waitFor();
  assert.deepEqual(await totals.allTextContents(), [
    "1 ETH",
    "0.2 ETH",
    "0.8 ETH",
  ]);
  const bars = page.locator(".bars button");
  assert.equal(await bars.count(), 7);
  await bars.first().click();
  await page
    .locator(".day")
    .getByText(/операций 0/)
    .waitFor();
  await button("30 дней").click();
  assert.equal(await bars.count(), 30);
  const download = page.waitForEvent("download");
  await button("Скачать CSV").click();
  const csv = await readFile(await (await download).path(), "utf8");
  assert.equal(csv.split("\n").length, 31);
  assert.match(csv, /;1;0,2;0,8;2$/);
  await page.setViewportSize({ width: 375, height: 812 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await button("Обзор").click();
  await button("История заявки №1 →").click();
  await page.getByText(/Отзыв подписи №1/).waitFor();
  const replay = page.getByRole("region", { name: "Ход голосования" });
  await replay.getByText("Шаг 6 из 6").waitFor();
  await button("← Назад").click();
  await button("← Назад").click();
  await replay.getByText(/Подпись отозвана/).waitFor();
  assert.equal(await replay.locator("code").count(), 1);
  await button("Далее →").click();
  assert.equal(await replay.locator("code").count(), 2);
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  const query = page.getByLabel("Поиск по истории");
  assert.equal(await query.inputValue(), "№1");
  await page.getByLabel("Событие", { exact: true }).selectOption("Executed");
  assert.equal(await replay.count(), 0);
  await query.fill("АФИШИ");
  await page.getByText("Событий — 1", { exact: true }).waitFor();
  await query.fill("№12");
  await page.getByText("Совпадений нет").waitFor();
  await button("Сбросить").click();
  await page.getByText(/Отзыв подписи №1/).waitFor();
  await page.setViewportSize({ width: 375, height: 812 });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await button("Заявки").click();
  const { accounts } = await (
    await page.request.get(new URL("/network.json", page.url()).href)
  ).json();
  const candidate = accounts[3];
  const propose = async (label, memo) => {
    await button("＋ Новая заявка").click();
    await page.getByLabel("Тип заявки").selectOption({ label });
    await page.getByLabel("Обоснование").fill(memo);
  };
  await propose("Добавление владельца", "Расширение команды");
  await page.getByLabel("Новый адрес").fill(candidate);
  await button("Подтвердить").click();
  await page.getByText("Расширение команды", { exact: true }).waitFor();
  await page.getByText("2 из 3", { exact: true }).waitFor();
  assert.equal(
    await report.locator("summary strong").first().innerText(),
    "0.2 ETH",
  );
  assert(await button("Исполнить").isDisabled());
  await switchTo(0);
  await button("Подписать").click();
  await button("Исполнить").click();
  await page.getByText("2 из 4", { exact: true }).waitFor();
  await switchTo(3);
  await progress(0);
  await propose("Исключение владельца", "Выход из команды");
  await page.getByLabel("Кого исключить").selectOption(candidate);
  await button("Подтвердить").click();
  await page.getByText("Выход из команды", { exact: true }).waitFor();
  await switchTo(1);
  await button("Подписать").click();
  await button("Исполнить").click();
  await page.getByText("2 из 3", { exact: true }).waitFor();
  await switchTo(3);
  await button("＋ Новая заявка").waitFor();
  await progress(2);
  assert(await button("＋ Новая заявка").isDisabled());
  await switchTo(0);
  await propose("Перевод", "Аренда зала");
  await page.getByLabel("Адрес получателя").fill(candidate);
  await page
    .getByLabel("Категория расхода")
    .selectOption({ label: "Мероприятия" });
  await page.getByLabel("Сумма в ETH").fill("1.1");
  await page.locator("form").getByText("Сверх доступного лимита").waitFor();
  await page.getByLabel("Сумма в ETH").fill("0.1");
  assert.equal(
    await page.locator("form .forecast strong").first().innerText(),
    "0.7 ETH",
  );
  await button("Подтвердить").click();
  await page.getByText("Категория · Мероприятия").waitFor();
  await page.reload();
  await progress(2);
  await page.getByText("Категория · Мероприятия").waitFor();
  await page.getByText("Категория · Дизайн").waitFor();
  await propose("Перевод", "Печать");
  await page.getByLabel("Адрес получателя").fill(candidate);
  await page.getByLabel("Сумма в ETH").fill("0.8");
  await button("Подтвердить").click();
  await page.getByRole("heading", { name: "Печать" }).waitFor();
  await button("План").click();
  await button("Выбрать все").click();
  await plan.getByText("Не хватает 0.1 ETH").waitFor();
  await page.getByRole("checkbox", { name: "Аренда зала" }).uncheck();
  await plan.getByText("Останется доступно 0 ETH").waitFor();
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await button("Обзор").click();
  await button("＋ Новая казна").click();
  await button("Подтвердить").click();
  await progress(0);
  await page.getByLabel("Казна", { exact: true }).selectOption({ index: 0 });
  await progress(2);
  const print = page.locator(".request").filter({ hasText: "Печать" });
  await page.clock.setFixedTime(new Date(Date.now() + 23.5 * 3600000));
  await print.locator(".countdown.urgent").waitFor();
  await notices.locator("summary").click();
  await notices
    .getByRole("button", { name: /не больше часа.*Печать/ })
    .waitFor();
  await page.clock.setFixedTime(new Date(Date.now() + 25 * 3600000));
  await print.getByText("Просрочена", { exact: true }).waitFor();
  assert.equal(await print.getByRole("timer").count(), 0);
  assert.equal(await button("Исполнить").count(), 0);
  console.log("Demo passed");
} finally {
  await browser.close();
}
