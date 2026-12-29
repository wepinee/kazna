import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { formatEther, getAddress, parseEther } from "viem";

// Изолированный браузер без расширений. Все операции проходят только на локальном Anvil.
const browser = await chromium.launch({
  channel: process.platform === "win32" ? "msedge" : "chrome",
  headless: true,
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  await page.goto("http://127.0.0.1:5173/");
  const button = (name) => page.getByRole("button", { name, exact: true });
  const actor = page.getByLabel("Участник");
  const connect = button("Подключить MetaMask");
  const alert = page.getByRole("alert");
  await button("Пополнить").waitFor();
  const { accounts } = await (
    await page.request.get("http://127.0.0.1:5173/network.json")
  ).json();
  const initial = await actor.inputValue();
  const balance = page.locator("h1");
  const start = parseEther((await balance.innerText()).split(" ")[0]);
  await connect.click();
  await alert.filter({ hasText: /Не удалось найти MetaMask/ }).waitFor();

  // Провайдер появляется после загрузки страницы.
  await page.evaluate((account) => {
    const listeners = new Map();
    window.testWallet = {
      chain: "0x1",
      mode: "ok",
      requests: 0,
      sent: [],
      emit(event) {
        for (const fn of listeners.get(event) ?? []) fn();
      },
    };
    const state = window.testWallet;
    window.ethereum = {
      isMetaMask: true,
      on(event, fn) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(fn);
      },
      removeListener(event, fn) {
        listeners.get(event)?.delete(fn);
      },
      async request({ method, params }) {
        if (method === "eth_chainId") return state.chain;
        if (method === "eth_accounts") return [account];
        if (method === "eth_requestAccounts") {
          state.requests++;
          if (state.mode === "switch") state.chain = "0x1";
          if (state.mode === "empty") return [];
          if (state.mode === "cancel")
            throw Object.assign(new Error("Отменено"), { code: 4001 });
          return [account];
        }
        if (method !== "eth_sendTransaction" || state.chain !== "0x7a69")
          throw new Error("Неожиданный вызов " + method);
        state.sent.push(params[0].from);
        const response = await fetch("http://127.0.0.1:8545", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        const { result, error } = await response.json();
        if (error) throw Error(error.message);
        return result;
      },
    };
  }, accounts[1]);
  // Отсутствующий кошелёк не должен открывать MetaMask.
  await button("Подключить Zerion").click();
  await alert.filter({ hasText: /Не удалось найти Zerion/ }).waitFor();
  await button("Подключить Rabby Wallet").click();
  await alert.filter({ hasText: /Не удалось найти Rabby Wallet/ }).waitFor();
  const configure = (mode) =>
    page.evaluate((mode) => {
      window.testWallet.chain = "0x7a69";
      window.testWallet.mode = mode;
    }, mode);
  await connect.click();
  await alert.filter({ hasText: /Anvil 31337/ }).waitFor();
  assert.equal(await page.evaluate(() => window.testWallet.requests), 0);
  for (const [mode, text] of [
    ["empty", /не предоставил адрес/],
    ["cancel", /Запрос отклонён в кошельке/],
    ["switch", /Anvil 31337/],
  ]) {
    await configure(mode);
    await connect.click();
    await alert.filter({ hasText: text }).waitFor();
    assert.equal(await actor.inputValue(), initial);
  }
  assert.equal(await page.evaluate(() => window.testWallet.requests), 3);
  assert.deepEqual(await page.evaluate(() => window.testWallet.sent), []);
  await configure("ok");
  for (const event of ["accountsChanged", "chainChanged", "disconnect"]) {
    await connect.click();
    await page.waitForFunction(
      () =>
        document.querySelector('select[aria-label="Участник"]').value === "",
    );
    await button("Пополнить").waitFor();
    assert.equal(await actor.inputValue(), "");
    if (event === "accountsChanged") {
      await button("Пополнить").click();
      await page.getByLabel("Сумма в ETH").fill("0.01");
      await button("Подтвердить").click();
      await page
        .getByRole("heading", {
          name: formatEther(start + parseEther("0.01")) + " ETH",
          exact: true,
        })
        .waitFor();
      assert.deepEqual(
        (await page.evaluate(() => window.testWallet.sent)).map((a) =>
          getAddress(a),
        ),
        [getAddress(accounts[1])],
      );
    }
    await button("Пополнить").click();
    await page.evaluate((event) => window.testWallet.emit(event), event);
    await alert.filter({ hasText: /Выбран Демо 1/ }).waitFor();
    assert.equal(await actor.inputValue(), initial);
    assert.equal(await page.locator("form").count(), 0);
  }
  await page.evaluate(() => {
    const injected = window.ethereum;
    window.zerionWallet = { ...injected, isZerion: true };
    window.ethereum = {
      providers: [window.zerionWallet, { ...injected, isRabby: true }],
    };
  });
  await connect.click();
  await alert.filter({ hasText: /Не удалось найти MetaMask/ }).waitFor();
  for (const name of ["Zerion", "Rabby Wallet"]) {
    await button("Подключить " + name).click();
    await actor
      .locator("option:checked")
      .filter({ hasText: name })
      .waitFor({ state: "attached" });
    await actor.selectOption(initial);
  }
  console.log(
    "Проверены подключение, отказ, смена сети, пополнение и сброс кошелька",
  );
} finally {
  await browser.close();
}
