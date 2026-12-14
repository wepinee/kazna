import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { randomUUID } from "node:crypto";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const run = (...args) => execFileSync("git", args, { stdio: "inherit" });
const terminal = createInterface({
  input: process.stdin,
  output: process.stdout,
});
async function ask(question) {
  const value = (await terminal.question(question + " ")).trim();
  if (!value) throw Error("Пустой ответ. Проверка остановлена.");
  return value;
}

async function review() {
  process.chdir(git("rev-parse", "--show-toplevel"));
  if (
    git("status", "--porcelain") ||
    git("branch", "--show-current") !== "main"
  )
    throw Error("Сначала откройте чистую ветку main в своей копии проекта.");
  const remote = git("remote", "get-url", "--push", "origin");
  if (
    !/^(https:\/\/github\.com\/|git@github\.com:)wepinee\/kazna(\.git)?$/i.test(
      remote,
    )
  )
    throw Error("Проверьте адрес origin. Ожидается wepinee/kazna.");
  const author = git("var", "GIT_AUTHOR_IDENT");
  console.log("Автор по настройкам Git —", author);
  console.log(
    "Email попадёт в историю. Используйте свой адрес GitHub noreply.",
  );
  if ((await ask("Это ваш профиль? Введите да для продолжения.")) !== "да")
    return;
  const base = git("rev-parse", "HEAD");
  const topic = await ask("Какую функцию вы проверили?");
  const steps = await ask("Какие действия вы выполнили?");
  const expected = await ask("Что ожидали увидеть?");
  const actual = await ask("Что произошло при проверке?");
  const verdict = await ask("Какой вывод сделали? Что стоит изменить?");
  const id = randomUUID().slice(0, 8);
  const branch = "codex/review-" + id;
  const file = "reviews/" + id + ".md";
  const message = "Проверка работы функции «" + topic + "»";
  const report =
    [
      "# " + message,
      "Проверена версия `" + base + "`.",
      "## Шаги",
      steps,
      "## Ожидание",
      expected,
      "## Результат",
      actual,
      "## Вывод",
      verdict,
    ].join("\n\n") + "\n";
  console.log(report);
  if (
    (await ask("Создать ветку и коммит только с этим отчётом? Введите да.")) !==
    "да"
  )
    return;
  if (
    git("status", "--porcelain") ||
    git("rev-parse", "HEAD") !== base ||
    git("branch", "--show-current") !== "main" ||
    existsSync(file)
  )
    throw Error("Состояние проекта изменилось. Повторите проверку.");
  run("switch", "-c", branch);
  mkdirSync("reviews", { recursive: true });
  writeFileSync(file, report, { flag: "wx" });
  run("add", "--", file);
  run("commit", "-m", message, "--only", "--", file);
  console.log(
    "Коммит сохранён локально. Для отправки позже — git push -u origin " +
      branch,
  );
  if (
    (await ask(
      "Отправить ветку в wepinee/kazna и запустить CI? Введите да.",
    )) !== "да"
  )
    return;
  run("push", "-u", "origin", branch);
  console.log("Откройте запрос на слияние в браузере");
  console.log(
    "https://github.com/wepinee/kazna/compare/main..." + branch + "?expand=1",
  );
}

try {
  await review();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  terminal.close();
}
