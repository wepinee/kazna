import { chromium } from "playwright-core";
import { preview } from "vite";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { getAddress } from "viem";

// Изолированная сеть и тестовый EIP-1193. Запросов в публичную сеть нет.
const probe = createServer();
await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
const { port } = probe.address();
await new Promise((resolve) => probe.close(resolve));
const binary =
  "node_modules/@foundry-rs/anvil-" +
  process.platform +
  "-amd64/bin/anvil" +
  (process.platform === "win32" ? ".exe" : "");
const node = spawn(
  existsSync(binary) ? binary : "anvil",
  [
    "--silent",
    "--host",
    "127.0.0.1",
    "--port",
    String(port),
    "--chain-id",
    "11155111",
  ],
  { windowsHide: true, stdio: "ignore" },
);
const request = async (method, params = []) => {
  const response = await fetch("http://127.0.0.1:" + port, {
    method: "POST",
    signal: AbortSignal.timeout(method === "anvil_mine" ? 60000 : 15000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const { result, error } = await response.json();
  if (error) throw Error(error.message);
  return result;
};
let browser, server, page;
try {
  for (let i = 0; i < 80; i++) {
    if (node.exitCode !== null) throw Error("Anvil завершился до запуска");
    if (await request("eth_chainId").catch(() => null)) break;
    await delay(100);
  }
  assert.equal(await request("eth_chainId"), "0xaa36a7");
  const accounts = (await request("eth_accounts")).map((a) => getAddress(a));
  server = await preview({
    build: { outDir: "dist/sepolia" },
    preview: { host: "127.0.0.1", port: 15182, open: false },
  });
  const url = server.resolvedUrls.local[0];
  browser = await chromium.launch({
    channel: process.platform === "win32" ? "msedge" : "chrome",
    headless: true,
  });
  page = await browser.newPage();
  page.setDefaultTimeout(16000);
  page.on("pageerror", (e) => console.error(e.message));
  const users = { MetaMask: 0, Zerion: 1, "Rabby Wallet": 0 };
  const networks = new Map();
  const permissions = new Set();
  const calls = [];
  // Запасной RPC в тестах также читает только из локального Anvil.
  const backupCalls = [];
  await page.route(
    "https://ethereum-sepolia-rpc.publicnode.com/**",
    async (route) => {
      const body = route.request().postDataJSON();
      const results = await Promise.all(
        [body].flat().map(async ({ method, params, id }) => {
          backupCalls.push(method);
          assert(
            [
              "eth_getTransactionReceipt",
              "eth_getCode",
              "eth_blockNumber",
              "eth_getLogs",
              "eth_call",
              "eth_getBalance",
            ].includes(method),
          );
          return { id, jsonrpc: "2.0", result: await request(method, params) };
        }),
      );
      await route.fulfill({
        json: Array.isArray(body) ? results : results[0],
        headers: { "access-control-allow-origin": "*" },
      });
    },
  );
  let sent = 0;
  let noFunds = true;
  let invalidCode = false;
  await page.exposeFunction("testRPC", async (name, { method, params }) => {
    const actor = users[name];
    const network = networks.get(name) ?? "0x1";
    calls.push({ name, method });
    if (method === "eth_requestAccounts") {
      permissions.add(name);
      return [accounts[actor]];
    }
    if (method === "eth_accounts")
      return permissions.has(name) ? [accounts[actor]] : [];
    if (method === "eth_chainId") return network;
    if (method === "wallet_switchEthereumChain") {
      assert.equal(params[0].chainId, "0xaa36a7");
      networks.set(name, params[0].chainId);
      return null;
    }
    assert.equal(network, "0xaa36a7");
    if (method === "eth_getBalance" && noFunds) return "0x0";
    if (method === "eth_getCode" && invalidCode) return "0x1234";
    if (method === "eth_sendTransaction") {
      assert.equal(getAddress(params[0].from), accounts[actor]);
      sent++;
    }
    if (method === "eth_getLogs") {
      assert(BigInt(params[0].fromBlock) > 0n);
      assert(BigInt(params[0].toBlock) - BigInt(params[0].fromBlock) < 2000n);
    }
    return request(method, params);
  });
  await page.addInitScript(() => {
    const wallets = [
      ["MetaMask", "io.metamask"],
      ["Zerion", "io.zerion.wallet"],
      ["Rabby Wallet", "io.rabby"],
    ].map(([name, rdns]) => ({
      info: { name, rdns, uuid: crypto.randomUUID() },
      provider: {
        isMetaMask: true,
        request: (args) => {
          const fault = window.rabbyFault;
          if (
            fault &&
            name === "Rabby Wallet" &&
            args.method === fault.method
          ) {
            fault.calls++;
            if (fault.calls <= fault.count)
              return Promise.reject({ code: -32603, message: fault.message });
          }
          if (
            window.stallReceipt &&
            args.method === "eth_getTransactionReceipt"
          )
            return new Promise(() => {});
          if (
            window.stallRabby &&
            name === "Rabby Wallet" &&
            args.method === "eth_requestAccounts"
          )
            return new Promise((resolve) => {
              window.finishRabby = resolve;
            });
          return window.testRPC(name, args);
        },
        on() {},
        removeListener() {},
      },
    }));
    // Провайдер по умолчанию отличается от выбранного вторым участником.
    window.ethereum = wallets[0].provider;
    window.addEventListener("eip6963:requestProvider", () => {
      for (const detail of wallets) {
        window.dispatchEvent(
          new CustomEvent("eip6963:announceProvider", { detail }),
        );
      }
    });
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const connect = (name) => button("Подключить " + name).click();
  function checkCalls(name) {
    assert.deepEqual([...new Set(calls.map((c) => c.name))], [name]);
    for (const method of [
      "eth_requestAccounts",
      "wallet_switchEthereumChain",
      "eth_getLogs",
      "eth_sendTransaction",
    ])
      assert(
        calls.some((c) => c.method === method),
        name + " · " + method,
      );
    calls.length = 0;
  }
  const confirm = () => button("Подтвердить").click();
  await page.goto(url + "?deployment=new");
  await connect("MetaMask");
  await button("Развернуть фабрику").click();
  await page
    .getByRole("alert")
    .filter({ hasText: /Для комиссии/ })
    .waitFor();
  assert.equal(sent, 0);
  noFunds = false;
  await button("Развернуть фабрику").click();
  await button("＋ Новая казна").click();
  const shared = page.url();
  assert.match(shared, /deployment=0x[a-f0-9]{64}/);
  const owners = page.locator("textarea");
  assert.equal(await owners.inputValue(), accounts[0]);
  await owners.fill(accounts.slice(0, 2).join("\n"));
  await page.getByLabel("Порог").fill("3");
  await confirm();
  await page
    .locator("form")
    .getByText(/Порог должен/)
    .waitFor();
  assert.equal(sent, 1);
  await page.getByLabel("Порог").fill("2");
  await confirm();
  await button("Пополнить").click();
  await page.getByLabel("Сумма в ETH").fill("0.005");
  await confirm();
  await page.getByRole("heading", { name: "0.005 ETH", exact: true }).waitFor();
  await button("＋ Новая заявка").click();
  await page.getByLabel("Адрес получателя").fill(accounts[2]);
  await page.getByLabel("Обоснование").fill("Проверка");
  await page.getByLabel("Сумма в ETH").fill("0.001");
  await confirm();
  await button("Отозвать").waitFor();
  await button("Сменить кошелёк").click();
  await button("Подключить Zerion").waitFor();
  assert.equal(page.url(), shared);
  checkCalls("MetaMask");
  await page.evaluate(() => localStorage.clear());
  invalidCode = true;
  await request("anvil_mine", ["0x810"]);
  await connect("Zerion");
  await page
    .getByRole("alert")
    .filter({ hasText: /Код контракта/ })
    .waitFor();
  invalidCode = false;
  await button("Открыть фабрику").click();
  await page
    .locator("header")
    .getByText(/Zerion ·/)
    .waitFor();
  await button("Подписать").click();
  await button("Исполнить").click({ trial: true });
  await button("Сменить кошелёк").click();
  await button("Подключить Rabby Wallet").waitFor();
  checkCalls("Zerion");
  await connect("Rabby Wallet");
  await page
    .locator("header")
    .getByText(/Rabby Wallet ·/)
    .waitFor();
  await button("Исполнить").click();
  await page.getByRole("heading", { name: "0.004 ETH", exact: true }).waitFor();
  assert.equal(sent, 6);
  checkCalls("Rabby Wallet");
  assert.deepEqual(backupCalls, []);

  // Для общей фабрики старая квитанция не нужна. Неверный код по-прежнему блокирует вход.
  invalidCode = true;
  await page.goto(url);
  await connect("Zerion");
  await page
    .getByRole("alert")
    .filter({ hasText: /Код контракта/ })
    .waitFor();
  assert(!calls.some((c) => c.method === "eth_getTransactionReceipt"));
  assert.deepEqual(backupCalls, []);
  invalidCode = false;
  calls.length = 0;

  // Подвисший запрос квитанции у сторонней фабрики не должен блокировать вход.
  await page.goto(shared);
  await page.evaluate(() => {
    window.stallReceipt = true;
  });
  await connect("Zerion");
  await page.getByText(/Читаем Sepolia через PublicNode/).waitFor();
  await page.getByRole("heading", { name: "0.004 ETH", exact: true }).waitFor();
  await button("Пополнить").click();
  await page.getByLabel("Сумма в ETH").fill("0.001");
  await confirm();
  await page.getByRole("heading", { name: "0.005 ETH", exact: true }).waitFor();
  assert(backupCalls.includes("eth_getTransactionReceipt"));
  assert(backupCalls.includes("eth_getLogs"));
  assert.deepEqual(
    calls.filter((c) => c.method === "eth_sendTransaction").map((c) => c.name),
    ["Zerion"],
  );
  assert.equal(sent, 7);
  // Воспроизводим -32603 на разных шагах подключения, включая повторный вход.
  const rabby = "Rabby Wallet";
  async function simulateError(
    method,
    count,
    message = "Internal JSON-RPC error",
  ) {
    await page.goto(url + "?deployment=new");
    calls.length = 0;
    await page.evaluate(
      (fault) => {
        window.rabbyFault = fault;
      },
      { method, count, message, calls: 0 },
    );
    await connect(rabby);
  }
  const attempts = () => page.evaluate(() => window.rabbyFault.calls);
  for (const method of ["eth_accounts", "eth_chainId"]) {
    await simulateError(method, 1);
    await button("Развернуть фабрику").waitFor();
    assert.equal(await attempts(), 3); // сбой, успешный повтор, итоговая проверка
    assert(calls.every((c) => c.name === rabby));
    assert(!calls.some((c) => c.method === "eth_requestAccounts"));
    await simulateError(method, 3);
    await page
      .getByRole("alert")
      .filter({ hasText: method + ", -32603" })
      .waitFor();
    assert.equal(await attempts(), 2);
    assert(await button("Подключить Rabby Wallet").isEnabled());
  }
  await simulateError("eth_accounts", 1, "Site blocked");
  await page
    .getByRole("alert")
    .filter({ hasText: /блокировке/ })
    .waitFor();
  assert.equal(await attempts(), 1);
  assert.deepEqual(calls, []);
  await simulateError("eth_accounts", 1, "User rejected the request");
  await page
    .getByRole("alert")
    .filter({ hasText: /Запрос отклонён/ })
    .waitFor();
  assert.equal(await attempts(), 1);
  assert.deepEqual(calls, []);
  permissions.delete(rabby);
  networks.delete(rabby);
  for (const method of ["eth_requestAccounts", "wallet_switchEthereumChain"]) {
    await simulateError(method, 1);
    await page
      .getByRole("alert")
      .filter({ hasText: method + ", -32603" })
      .waitFor();
    assert.equal(await attempts(), 1);
    assert(!networks.has(rabby));
  }
  assert.equal(sent, 7);
  // Зависшее окно Rabby не должно менять выбранный кошелёк после отмены.
  await page.goto(url + "?deployment=new");
  calls.length = 0;
  permissions.delete("Rabby Wallet");
  networks.delete("Rabby Wallet");
  await page.evaluate(() => {
    window.stallRabby = true;
  });
  await connect("Rabby Wallet");
  await page
    .getByText("Разрешите доступ к адресу в окне Rabby Wallet.")
    .waitFor();
  await button("Прекратить ожидание").click();
  await page
    .getByRole("alert")
    .filter({ hasText: /Ожидание остановлено/ })
    .waitFor();
  await connect("MetaMask");
  await button("Развернуть фабрику").waitFor();
  await page.evaluate((account) => window.finishRabby([account]), accounts[0]);
  await page.getByText(/MetaMask ·/).waitFor();
  assert.deepEqual(
    calls.filter((c) => c.name === "Rabby Wallet").map((c) => c.method),
    ["eth_accounts"],
  );

  // Проверка таймаута с виртуальным временем, без минутной паузы в CI.
  await page.clock.install();
  await page.goto(url + "?deployment=new");
  await page.evaluate(() => {
    window.stallRabby = true;
  });
  await connect("Rabby Wallet");
  await page
    .getByText("Разрешите доступ к адресу в окне Rabby Wallet.")
    .waitFor();
  await page.clock.fastForward(61000);
  await page
    .getByRole("alert")
    .filter({ hasText: /Rabby Wallet не ответил/ })
    .waitFor();
  assert(await button("Подключить Zerion").isEnabled());
  // Разрешение уже выдано. Подключаемся без повторного вызова eth_requestAccounts.
  permissions.add("Rabby Wallet");
  calls.length = 0;
  await connect("Rabby Wallet");
  await button("Развернуть фабрику").waitFor();
  assert(!calls.some((c) => c.method === "eth_requestAccounts"));
  assert(calls.some((c) => c.method === "wallet_switchEthereumChain"));
  assert.equal(sent, 7);
  console.log(
    "Проверены три кошелька, ошибка -32603 в Rabby, отмена, таймаут, повторный вход, смена сети, фабрика, подпись и исполнение.",
  );
} catch (error) {
  console.error(
    await page
      ?.locator("body")
      .innerText({ timeout: 2000 })
      .catch(() => ""),
  );
  throw error;
} finally {
  await browser?.close();
  await server?.close();
  node.kill();
}
