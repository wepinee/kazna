import { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import Spending from "./Spending";
import {
  type Address,
  type EIP1193Provider,
  createPublicClient,
  createWalletClient,
  http,
  custom,
  getContract,
  getAddress,
  zeroAddress,
  parseEther,
  formatEther,
} from "viem";
import { foundry as chain } from "viem/chains";
import { abi, factory } from "./abi";
import "./style.css";

const preview = import.meta.env.VITE_PREVIEW === true;
const transport = http(
  preview ? "http://127.0.0.1:8546" : "http://127.0.0.1:8545",
  { retryCount: 0 },
);
const rpc = createPublicClient({ chain, transport });
const injected = (window as Window & { ethereum?: EIP1193Provider }).ethereum;
const short = (a: string) => a.slice(0, 6) + "…" + a.slice(-4);
const money = (n: bigint) => formatEther(n) + " ETH";
const types = [
  "Перевод",
  "Замена владельца",
  "Порог подписей",
  "Лимит на день",
  "Добавление владельца",
  "Исключение владельца",
];
const ADD = 4,
  REMOVE = 5;
const needsTarget = (kind: number) => kind < 2 || kind === ADD;
const needsPrevious = (kind: number) => kind === 1 || kind === REMOVE;
const changesTeam = (kind: number) => needsPrevious(kind) || kind === ADD;
const labels = {
  Deposit: "Пополнение",
  Signed: "Подпись",
  Created: "Новая заявка",
  Cancelled: "Отмена",
  Executed: "Исполнение",
  Revoked: "Отзыв подписи",
};
const categoryNames = [
  "Прочее",
  "Дизайн",
  "Разработка",
  "Мероприятия",
  "Оборудование",
];
async function load(address: Address, account: Address, categories: boolean) {
  const t = getContract({ address, abi, client: rpc });
  const events = await rpc.getContractEvents({
    address,
    abi,
    fromBlock: 0n,
    strict: true,
  });
  const now = BigInt(Math.floor(Date.now() / 1000));
  const [owners, threshold, limit, epoch, balance, spent] = await Promise.all([
    t.read.teamList(),
    t.read.threshold(),
    t.read.limit(),
    t.read.epoch(),
    rpc.getBalance({ address }),
    t.read.spent([now / 86400n]),
  ]);
  const requests = await Promise.all(
    events
      .flatMap((e) => (e.eventName === "Created" ? [e.args.id] : []))
      .reverse()
      .map(async (id) => {
        const [r, signed] = await Promise.all([
          t.read.get([id]),
          t.read.approved([id, account]),
        ]);
        const executed = events.some(
          (e) => e.eventName === "Executed" && e.args.id === id,
        );
        const status = r.closed
          ? executed
            ? "Исполнена"
            : "Отменена"
          : r.epoch !== epoch
            ? "Правила изменились"
            : r.deadline <= now
              ? "Просрочена"
              : "";
        const categoryName =
          r.kind === 0 && categories
            ? categoryNames[await t.read.categoryOf([id])]
            : undefined;
        return { ...r, id, signed, status, categoryName };
      }),
  );
  return {
    owners,
    threshold,
    limit,
    balance,
    spent,
    events,
    requests,
    address,
    account,
  };
}
function amount(s: string) {
  if (!/^\d+([.,]\d{1,18})?$/.test(s)) throw Error("Проверьте сумму в ETH");
  return parseEther(s.replace(",", "."));
}
function App({
  address,
  accounts,
  teamChanges,
  categories = false,
}: {
  address: Address;
  accounts: Address[];
  teamChanges?: boolean;
  categories?: boolean;
}) {
  const [account, setAccount] = useState(accounts[0]),
    [external, setExternal] = useState(false);
  const [vaults, setVaults] = useState<Address[]>([]),
    [index, select] = useState(0);
  const vault = vaults[index];
  const [data, setData] = useState<Awaited<ReturnType<typeof load>>>();
  const [panel, show] = useState(""),
    [kind, setKind] = useState(0),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [tick, refresh] = useState(0);
  const [history, archive] = useState(false);
  const wallet = createWalletClient({
    chain,
    account,
    transport: external && injected ? custom(injected) : transport,
  });
  useEffect(() => {
    let live = true;
    async function sync() {
      try {
        const list = (
          await rpc.getContractEvents({
            address,
            abi: factory,
            eventName: "Launched",
            fromBlock: 0n,
            strict: true,
          })
        ).map((e) => e.args.treasury);
        const result = await load(list[index], account, categories);
        if (live) {
          setVaults(list);
          setData(result);
        }
      } catch {
        if (live)
          fail("Нет связи с казной. Проверьте Anvil и обновите страницу.");
      }
    }
    sync();
    const timer = setInterval(sync, 4000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [account, index, tick, address, categories]);
  useEffect(() => {
    if (!external || !injected) return;
    function reset() {
      setExternal(false);
      setAccount(accounts[0]);
      show("");
    }
    injected.on("accountsChanged", reset);
    injected.on("chainChanged", reset);
    return () => {
      injected.removeListener("accountsChanged", reset);
      injected.removeListener("chainChanged", reset);
    };
  }, [external, accounts]);
  async function perform(task: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await task();
      show("");
      refresh((n) => n + 1);
    } catch (e) {
      fail(
        e instanceof Error ? e.message.split("\n")[0] : "Операция отклонена",
      );
    } finally {
      wait(false);
    }
  }
  async function connect() {
    if (!injected)
      throw Error(
        "Для подключения установите MetaMask или выберите участника демо.",
      );
    const w = createWalletClient({ chain, transport: custom(injected) });
    if ((await w.getChainId()) !== 31337)
      throw Error("Выберите локальную сеть Anvil 31337 в MetaMask.");
    setAccount(getAddress((await w.requestAddresses())[0]));
    setExternal(true);
  }
  const t = getContract({ address: vault ?? zeroAddress, abi, client: wallet });
  async function confirmTx(hash: Promise<Address>) {
    const receipt = await rpc.waitForTransactionReceipt({
      hash: await hash,
      pollingInterval: 200,
    });
    if (receipt.status !== "success") throw Error("Контракт отклонил операцию");
  }
  async function submit(f: FormData) {
    const field = (k: string) => String(f.get(k) ?? "").trim();
    if (panel === "Новая казна") {
      const team = field("team")
        .split(/[\s,]+/)
        .map((x) => getAddress(x));
      if (!team.includes(getAddress(account)))
        throw Error("Добавьте свой адрес в состав");
      await confirmTx(
        wallet.writeContract({
          address,
          abi: factory,
          functionName: "create",
          args: [team, BigInt(field("threshold")), amount(field("limit"))],
        }),
      );
      select(vaults.length);
    } else if (panel === "Пополнение") {
      await confirmTx(
        wallet.sendTransaction({ to: vault, value: amount(field("value")) }),
      );
    } else {
      const value = changesTeam(kind)
        ? 0n
        : kind === 2
          ? BigInt(field("value"))
          : amount(field("value"));
      const deadline = BigInt(
        Math.floor(Date.now() / 1000) + Number(field("minutes")) * 60,
      );
      const target = needsTarget(kind)
        ? getAddress(field("target"))
        : zeroAddress;
      if (needsTarget(kind) && (target === zeroAddress || target === vault))
        throw Error("Укажите другой адрес получателя");
      if (changesTeam(kind) && data?.owners.includes(target))
        throw Error("Этот адрес уже входит в состав владельцев");
      if (kind === 0 && categories) {
        await confirmTx(
          t.write.proposePayment([
            target,
            value,
            deadline,
            field("memo"),
            Number(field("category")),
          ]),
        );
      } else
        await confirmTx(
          t.write.propose([
            kind,
            target,
            needsPrevious(kind) ? getAddress(field("previous")) : zeroAddress,
            value,
            deadline,
            field("memo"),
          ]),
        );
    }
    archive(false);
  }
  const d =
    data?.address === vault && data?.account === account ? data : undefined;
  const member = d?.owners.includes(getAddress(account));
  const blocked =
    panel === "Новая заявка" &&
    d &&
    (kind === REMOVE && BigInt(d.owners.length) <= d.threshold
      ? "Исключение сделает порог недостижимым. Предложите замену владельца или сначала измените порог."
      : kind === ADD && d.owners.length >= 20
        ? "В казне уже 20 владельцев. Можно предложить замену."
        : "");
  const missions = [
    [
      "Общее дело",
      "Получите подпись второго владельца",
      d?.events.some(
        (e) =>
          e.eventName === "Signed" &&
          d.requests.some(
            (r) => r.id === e.args.id && r.author !== e.args.actor,
          ),
      ),
    ],
    [
      "Второе мнение",
      "Отзовите подпись до исполнения",
      d?.events.some((e) => e.eventName === "Revoked"),
    ],
    [
      "Право на ошибку",
      "Отмените свою заявку",
      d?.events.some((e) => e.eventName === "Cancelled"),
    ],
    [
      "Совет команды",
      "Измените правила голосованием",
      d?.requests.some((r) => r.kind !== 0 && r.status === "Исполнена"),
    ],
  ] as const;
  const score = missions.filter((m) => m[2]).length;
  return (
    <main>
      <header>
        <strong>
          <i>◈</i> Казна
        </strong>
        <small>●　Anvil · 31337</small>
        <select
          aria-label="Участник"
          disabled={busy}
          value={external ? "" : account}
          onChange={(e) => {
            setExternal(false);
            setAccount(e.target.value as Address);
            fail("");
          }}
        >
          {external && <option value=""> {short(account)}</option>}
          {accounts.map((a, i) => (
            <option key={a} value={a}>
              Демо {i + 1} · {short(a)}
            </option>
          ))}
        </select>
        {preview ? (
          <small>Тестовая сеть · 8546</small>
        ) : (
          <button disabled={busy} onClick={() => perform(connect)}>
            MetaMask
          </button>
        )}
      </header>
      {error && (
        <p role="alert">
          {error} <button onClick={() => fail("")}>Закрыть</button>
        </p>
      )}
      {busy && <p role="status">Ждём подтверждения…</p>}
      {!d ? (
        <p>Читаем события сети…</p>
      ) : (
        <fieldset disabled={busy}>
          <nav>
            <select
              aria-label="Казна"
              value={index}
              onChange={(e) => select(+e.target.value)}
            >
              {vaults.map((v, i) => (
                <option key={v} value={i}>
                  Казна №{i + 1} · {short(v)}
                </option>
              ))}
            </select>
            <button onClick={() => show("Новая казна")}>＋ Новая казна</button>
          </nav>
          <div className="grid">
            <section className="hero">
              <span>Баланс команды</span>
              <h1>
                {formatEther(d.balance)} <em>ETH</em>
              </h1>
              <p>
                Потрачено сегодня　{formatEther(d.spent)} /{" "}
                {d.limit ? money(d.limit) : "без лимита"}
              </p>
              <progress
                max={Number(d.limit) || 1}
                value={d.limit ? Math.min(Number(d.limit), Number(d.spent)) : 0}
              />
              <div>
                <button
                  className="primary"
                  disabled={!member}
                  onClick={() => {
                    setKind(0);
                    show("Новая заявка");
                  }}
                >
                  ＋ Новая заявка
                </button>{" "}
                <button onClick={() => show("Пополнение")}>Пополнить</button>
              </div>
            </section>
            <section>
              <h2>
                Владельцы{" "}
                <b>
                  {String(d.threshold)} из {d.owners.length}
                </b>
              </h2>
              {d.owners.map((a, i) => (
                <details key={a}>
                  <summary>
                    {i + 1}　{short(a)} {a === getAddress(account) && " · Вы"}
                  </summary>
                  <code>{a}</code>
                </details>
              ))}
              <details>
                <summary>Адрес казны</summary>
                <code>{vault}</code>
              </details>
            </section>
          </div>
          <div className="grid">
            <article>
              <nav>
                {["Заявки", "История"].map((x, i) => (
                  <button
                    key={x}
                    className={history === !!i ? "active" : ""}
                    onClick={() => archive(!!i)}
                  >
                    {x}
                  </button>
                ))}
              </nav>
              {history
                ? d.events
                    .slice()
                    .reverse()
                    .map((e) => (
                      <section key={e.transactionHash + e.logIndex}>
                        <b>Блок {String(e.blockNumber)}</b>
                        {labels[e.eventName]}{" "}
                        {"id" in e.args
                          ? "№" + (e.args.id + 1n)
                          : money(e.args.amount)}
                        <p>{e.args.actor}</p>
                        <code>{e.transactionHash}</code>
                      </section>
                    ))
                : d.requests.map((r) => {
                    const ready = r.votes >= d.threshold;
                    const reason =
                      r.kind !== 0
                        ? ""
                        : r.value > d.balance
                          ? "Недостаточно средств"
                          : d.limit && d.spent + r.value > d.limit
                            ? "Превышен дневной лимит"
                            : "";
                    return (
                      <section key={String(r.id)}>
                        <b>
                          {r.status ||
                            (ready ? "Можно исполнить" : "Сбор подписей")}
                        </b>
                        <span>
                          №{String(r.id + 1n)} · {types[r.kind]}
                        </span>
                        <h2>{r.memo}</h2>
                        {r.categoryName && (
                          <small>Категория · {r.categoryName}</small>
                        )}
                        {changesTeam(r.kind) ? (
                          <>
                            {needsPrevious(r.kind) && (
                              <p>Выходит　{r.previous}</p>
                            )}
                            {needsTarget(r.kind) && <p>Входит　{r.target}</p>}
                          </>
                        ) : (
                          <strong>
                            {r.kind === 2
                              ? String(r.value) + " подписей"
                              : money(r.value)}
                          </strong>
                        )}
                        {r.kind === 0 && <p>Кому　{r.target}</p>}
                        <p>
                          Автор　{short(r.author)} · до{" "}
                          {new Date(Number(r.deadline) * 1000).toLocaleString(
                            "ru",
                          )}
                        </p>
                        <p>
                          Подписи　{String(r.votes)}
                          {!r.status && " / " + d.threshold}
                        </p>
                        {!r.status && member && (
                          <>
                            {reason && <p>{reason}</p>}
                            <button
                              className="primary"
                              onClick={() =>
                                perform(() =>
                                  confirmTx(
                                    r.signed
                                      ? t.write.revoke([r.id])
                                      : t.write.sign([r.id]),
                                  ),
                                )
                              }
                            >
                              {r.signed ? "Отозвать" : "Подписать"}
                            </button>{" "}
                            <button
                              disabled={!ready || !!reason}
                              onClick={() =>
                                perform(() =>
                                  confirmTx(t.write.execute([r.id])),
                                )
                              }
                            >
                              Исполнить
                            </button>{" "}
                            {r.author === getAddress(account) && (
                              <button
                                onClick={() =>
                                  perform(() =>
                                    confirmTx(t.write.cancel([r.id])),
                                  )
                                }
                              >
                                Отменить
                              </button>
                            )}
                          </>
                        )}
                      </section>
                    );
                  })}
              {!history && !d.requests.length && (
                <section>
                  Заявок пока нет. Создайте первую вместе с командой.
                </section>
              )}
            </article>
            <aside>
              <Spending
                key={vault}
                requests={d.requests}
                executed={
                  new Set(
                    d.events.flatMap((e) =>
                      e.eventName === "Executed" ? [e.args.id] : [],
                    ),
                  )
                }
              />
              <section className="quests">
                <b>{score} / 4</b>
                <h2>Миссии команды</h2>
                <progress max="4" value={score} />
                {missions.map(([name, desc, done]) => (
                  <div key={name} className={done ? "done" : ""}>
                    <strong>
                      {done ? "✓" : "◇"}　{name}
                    </strong>
                    <p>{desc}</p>
                  </div>
                ))}
                {score === 4 && <strong>✦ Совет экспертов</strong>}
              </section>
            </aside>
          </div>
          {panel && (
            <div className="overlay">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  perform(() => submit(f));
                }}
              >
                <h2>{panel}</h2>
                {error && <p role="alert">{error}</p>}
                {panel === "Новая казна" ? (
                  <>
                    <label>
                      Владельцы, по одному в строке
                      <textarea
                        name="team"
                        required
                        rows={4}
                        defaultValue={[
                          account,
                          ...accounts.filter((x) => x !== account),
                        ]
                          .slice(0, 3)
                          .join("\n")}
                      />
                    </label>
                    <label>
                      Порог
                      <input
                        name="threshold"
                        type="number"
                        min="2"
                        defaultValue="2"
                        required
                      />
                    </label>
                    <label>
                      Лимит в ETH, 0 отключает ограничение
                      <input name="limit" defaultValue="1" required />
                    </label>
                  </>
                ) : (
                  <>
                    {panel === "Новая заявка" && (
                      <>
                        <select
                          aria-label="Тип заявки"
                          value={kind}
                          onChange={(e) => setKind(+e.target.value)}
                        >
                          {types
                            .slice(0, teamChanges ? types.length : ADD)
                            .map((x, i) => (
                              <option key={x} value={i}>
                                {x}
                              </option>
                            ))}
                        </select>
                        {kind !== 0 && (
                          <p>
                            После исполнения все открытые заявки утратят силу.
                          </p>
                        )}
                        {blocked && <p role="alert">{blocked}</p>}
                        {!blocked && (kind === ADD || kind === REMOVE) && (
                          <p>
                            Порог после голосования — {String(d.threshold)} из{" "}
                            {d.owners.length + (kind === ADD ? 1 : -1)}
                          </p>
                        )}
                        {needsPrevious(kind) && (
                          <label>
                            {kind === REMOVE
                              ? "Кого исключить"
                              : "Кого заменить"}
                            <select name="previous">
                              {d.owners.map((x) => (
                                <option key={x}>{x}</option>
                              ))}
                            </select>
                          </label>
                        )}
                        {needsTarget(kind) && (
                          <label>
                            {kind === 0 ? "Адрес получателя" : "Новый адрес"}
                            <input
                              key={kind}
                              required
                              name="target"
                              placeholder="0x…"
                              list="demo-addresses"
                            />
                            <datalist id="demo-addresses">
                              {accounts.map(
                                (a, i) =>
                                  (kind === 0 || !d.owners.includes(a)) && (
                                    <option key={a} value={a}>
                                      Демо {i + 1}
                                    </option>
                                  ),
                              )}
                            </datalist>
                          </label>
                        )}
                        {kind === 0 && categories && (
                          <label>
                            Категория расхода
                            <select name="category">
                              {categoryNames.map((name, index) => (
                                <option key={name} value={index}>
                                  {name}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        <label>
                          Обоснование
                          <input required name="memo" maxLength={64} />
                        </label>
                        <label>
                          Срок в минутах
                          <input
                            name="minutes"
                            required
                            type="number"
                            min="1"
                            defaultValue="1440"
                          />
                        </label>
                      </>
                    )}
                    {(panel === "Пополнение" || !changesTeam(kind)) && (
                      <label>
                        {panel === "Пополнение" || kind === 0
                          ? "Сумма в ETH"
                          : kind === 2
                            ? "Порог"
                            : "Лимит в ETH, 0 отключает ограничение"}
                        <input name="value" required />
                      </label>
                    )}
                  </>
                )}
                <button className="primary" disabled={!!blocked}>
                  Подтвердить
                </button>{" "}
                <button
                  type="button"
                  onClick={() => {
                    show("");
                    fail("");
                  }}
                >
                  Закрыть
                </button>
              </form>
            </div>
          )}
        </fieldset>
      )}
    </main>
  );
}
const root = createRoot(document.getElementById("root")!);
fetch("/network.json")
  .then((r) => r.json())
  .then((config) => root.render(<App {...config} />))
  .catch(() =>
    root.render(<p>Запустите npm run dev для создания демосети.</p>),
  );
