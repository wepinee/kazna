import { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import Spending from "./Spending";
import Analytics from "./Analytics";
import Plan from "./Plan";
import Practice from "./Practice";
import { Countdown, Notifications, VoteHistory, updateVotes } from "./Activity";
import {
  type Address,
  type EIP1193Provider,
  UserRejectedRequestError,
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
const dashboard = import.meta.env.VITE_DASHBOARD === true;
const rpcPort = dashboard ? 8550 : preview ? 8546 : 8545;
const transport = http("http://127.0.0.1:" + rpcPort, { retryCount: 0 });
const rpc = createPublicClient({ chain, transport });
const daysByHash = new Map<Address, number>();
async function blockDay(hash: Address) {
  const cached = daysByHash.get(hash);
  if (cached !== undefined) return cached;
  const day = Number(
    (await rpc.getBlock({ blockHash: hash })).timestamp / 86400n,
  );
  if (daysByHash.size >= 1024) daysByHash.clear();
  daysByHash.set(hash, day);
  return day;
}
const getProvider = () =>
  (window as Window & { ethereum?: EIP1193Provider }).ethereum;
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
async function load(
  address: Address,
  account: Address,
  categories: boolean,
  analytics: boolean,
) {
  const t = getContract({ address, abi, client: rpc });
  const blockNumber = await rpc.getBlockNumber({ cacheTime: 0 });
  const at = { blockNumber };
  const events = await rpc.getContractEvents({
    address,
    abi,
    fromBlock: 0n,
    toBlock: blockNumber,
    strict: true,
  });
  const now = seconds();
  const [owners, threshold, limit, epoch, balance, spent] = await Promise.all([
    t.read.teamList(at),
    t.read.threshold(at),
    t.read.limit(at),
    t.read.epoch(at),
    rpc.getBalance({ address, blockNumber }),
    t.read.spent([now / 86400n], at),
  ]);
  const signatures = new Map<bigint, Set<Address>>();
  const completed = new Set<bigint>();
  for (const event of events) {
    if (event.eventName === "Executed") completed.add(event.args.id);
    if (event.eventName !== "Signed" && event.eventName !== "Revoked") continue;
    const { id } = event.args;
    const group = signatures.get(id) ?? new Set<Address>();
    updateVotes(group, event);
    signatures.set(id, group);
  }
  const requests = await Promise.all(
    events
      .flatMap((e) => (e.eventName === "Created" ? [e.args.id] : []))
      .reverse()
      .map(async (id) => {
        const [r, signed] = await Promise.all([
          t.read.get([id], at),
          t.read.approved([id, account], at),
        ]);
        const executed = completed.has(id);
        const signers = signatures.get(id) ?? new Set<Address>();
        const status = r.closed
          ? executed
            ? "Исполнена"
            : "Отменена"
          : r.epoch !== epoch
            ? "Правила изменились"
            : "";
        const categoryName =
          r.kind === 0 && categories
            ? categoryNames[await t.read.categoryOf([id], at)]
            : undefined;
        return { ...r, id, signed, signers, status, categoryName };
      }),
  );
  const byId = new Map(requests.map((r) => [r.id, r]));
  const movements = analytics
    ? await Promise.all(
        events.flatMap((e) => {
          const payment =
            e.eventName === "Executed" ? byId.get(e.args.id) : undefined;
          if (e.eventName !== "Deposit" && payment?.kind !== 0) return [];
          const deposit = e.eventName === "Deposit" ? e.args.amount : 0n;
          return [
            blockDay(e.blockHash).then((day) => ({ day, deposit, payment })),
          ];
        }),
      )
    : undefined;
  return {
    movements,
    today: Number(now / 86400n),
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
export type Snapshot = Awaited<ReturnType<typeof load>>;
const seconds = () => BigInt(Math.floor(Date.now() / 1000));
function amount(s: string) {
  if (!/^\d+([.,]\d{1,18})?$/.test(s)) throw Error("Проверьте сумму в ETH");
  return parseEther(s.replace(",", "."));
}
function Forecast({
  value,
  balance,
  limit,
  spent,
}: {
  value: bigint;
  balance: bigint;
  limit: bigint;
  spent: bigint;
}) {
  const left = limit > spent ? limit - spent : 0n;
  const shortage = value > balance;
  const capped = limit !== 0n && value > left;
  return (
    <div className="forecast" aria-label="Прогноз перевода" role="group">
      <div>
        <span>
          {shortage ? "Не хватает на балансе" : "Баланс после перевода"}
        </span>
        <strong className={shortage ? "warning" : ""}>
          {money(shortage ? value - balance : balance - value)}
        </strong>
      </div>
      <div>
        <span>
          {capped ? "Сверх доступного лимита" : "Остаток лимита на день"}
        </span>
        <strong className={capped ? "warning" : ""}>
          {limit === 0n
            ? "Без лимита"
            : money(capped ? value - left : left - value)}
        </strong>
      </div>
      <small>
        Расчёт на текущий момент. Открытые заявки не резервируют средства.
      </small>
    </div>
  );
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
    [provider, setProvider] = useState<EIP1193Provider>();
  const [vaults, setVaults] = useState<Address[]>([]),
    [index, select] = useState(0);
  const vault = vaults[index];
  const [data, setData] = useState<Snapshot>();
  const [now, setNow] = useState(seconds);
  useEffect(() => {
    const timer = setInterval(() => setNow(seconds()), 1000);
    return () => clearInterval(timer);
  }, []);
  const [panel, show] = useState(""),
    [kind, setKind] = useState(0),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [tick, refresh] = useState(0);
  const [tab, setTab] = useState("Заявки");
  const history = tab === "История";
  const [inputValue, setInputValue] = useState("");
  const draftValue = /^\d+([.,]\d{1,18})?$/.test(inputValue.trim())
    ? amount(inputValue.trim())
    : 0n;
  const [screen, setScreen] = useState(dashboard ? "Аналитика" : "Обзор");
  const analytics = screen === "Аналитика";
  const [query, search] = useState("");
  const [eventType, filterEvents] = useState("");
  const wallet = createWalletClient({
    chain,
    account,
    transport: provider ? custom(provider) : transport,
  });
  useEffect(() => {
    let live = true;
    let loading = false;
    async function sync() {
      if (loading) return;
      loading = true;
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
        const result = await load(list[index], account, categories, analytics);
        if (live) {
          setVaults(list);
          setData(result);
        }
      } catch {
        if (live)
          fail("Нет связи с казной. Проверьте Anvil и обновите страницу.");
      } finally {
        loading = false;
      }
    }
    sync();
    const timer = setInterval(sync, 4000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [account, index, tick, address, categories, analytics]);
  useEffect(() => {
    if (!provider) return;
    function reset() {
      setProvider(undefined);
      setAccount(accounts[0]);
      show("");
      fail(
        "Связь с кошельком сброшена. Выбран Демо 1. Подключите MetaMask заново.",
      );
    }
    provider.on("accountsChanged", reset);
    provider.on("chainChanged", reset);
    provider.on("disconnect", reset);
    return () => {
      provider.removeListener("accountsChanged", reset);
      provider.removeListener("chainChanged", reset);
      provider.removeListener("disconnect", reset);
    };
  }, [provider, accounts]);
  async function perform(task: () => Promise<void>) {
    wait(true);
    fail("");
    try {
      await task();
      show("");
      refresh((n) => n + 1);
    } catch (e) {
      fail(
        e instanceof UserRejectedRequestError
          ? "Запрос отклонён в кошельке."
          : e instanceof Error
            ? e.message.split("\n")[0]
            : "Операция отклонена",
      );
    } finally {
      wait(false);
    }
  }
  async function connect() {
    const injected = getProvider();
    if (!injected)
      throw Error(
        "Для подключения установите MetaMask или выберите участника демо.",
      );
    const w = createWalletClient({ chain, transport: custom(injected) });
    async function checkChain() {
      if ((await w.getChainId()) !== chain.id)
        throw Error("Выберите локальную сеть Anvil 31337 в MetaMask.");
    }
    await checkChain();
    const [selected] = await w.requestAddresses();
    if (!selected)
      throw Error("Кошелёк не предоставил адрес. Выберите аккаунт в MetaMask.");
    // Сеть может измениться, пока в расширении открыто окно подтверждения.
    await checkChain();
    setAccount(getAddress(selected));
    setProvider(injected);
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
    setTab("Заявки");
  }
  const d =
    data?.address === vault && data?.account === account
      ? {
          ...data,
          requests: data.requests.map((r) =>
            !r.status && r.deadline <= now ? { ...r, status: "Просрочена" } : r,
          ),
        }
      : undefined;
  function showHistory(id: bigint) {
    search("№" + (id + 1n));
    filterEvents("");
    setScreen("Обзор");
    setTab("История");
    requestAnimationFrame(() =>
      document.querySelector("article")?.scrollIntoView(),
    );
  }
  const member = d?.owners.includes(getAddress(account));
  const pending =
    d?.requests.filter(
      (r) => member && !r.status && !r.signed && r.votes < d.threshold,
    ) ?? [];
  const blocked =
    panel === "Новая заявка" &&
    d &&
    (kind === REMOVE && BigInt(d.owners.length) <= d.threshold
      ? "Исключение сделает порог недостижимым. Предложите замену владельца или сначала измените порог."
      : kind === ADD && d.owners.length >= 20
        ? "В казне уже 20 владельцев. Можно предложить замену."
        : "");
  const [personal, setPersonal] = useState(true);
  const actor = getAddress(account);
  const own = d?.events.filter((e) => getAddress(e.args.actor) === actor) ?? [];
  const requestsById = new Map(d?.requests.map((r) => [r.id, r]));
  const needle = query.trim().toLowerCase();
  const journal = history
    ? (d?.events
        .filter((event) => {
          if (eventType && event.eventName !== eventType) return false;
          if (!needle) return true;
          const id = "id" in event.args ? event.args.id : undefined;
          const request = id === undefined ? undefined : requestsById.get(id);
          if (/^№?\d+$/.test(needle))
            return (
              id !== undefined && String(id + 1n) === needle.replace("№", "")
            );
          return [
            event.args.actor,
            event.transactionHash,
            request?.memo,
            request?.categoryName,
            request?.target,
            request?.previous,
          ].some(
            (value) =>
              value &&
              value !== zeroAddress &&
              value.toLowerCase().includes(needle),
          );
        })
        .reverse() ?? [])
    : [];
  const joined = (id: bigint, signer: Address) => {
    const request = requestsById.get(id);
    return !!request && getAddress(request.author) !== getAddress(signer);
  };
  const badges = [
    [
      "Инициатор",
      "Создайте первую заявку",
      own.some((e) => e.eventName === "Created"),
    ],
    [
      "Второй голос",
      "Подпишите заявку другого владельца",
      own.some((e) => e.eventName === "Signed" && joined(e.args.id, actor)),
    ],
    [
      "Пересмотр",
      "Отзовите свою подпись",
      own.some((e) => e.eventName === "Revoked"),
    ],
    [
      "Организатор",
      "Предложите изменение правил, которое команда исполнит",
      d?.requests.some(
        (r) =>
          r.kind !== 0 &&
          getAddress(r.author) === actor &&
          r.status === "Исполнена",
      ),
    ],
  ] as const;
  const missions = [
    [
      "Общее дело",
      "Получите подпись второго владельца",
      d?.events.some(
        (e) => e.eventName === "Signed" && joined(e.args.id, e.args.actor),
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
  const goals = personal ? badges : missions;
  const score = goals.filter((m) => m[2]).length;
  const level = ["Новичок", "Участник", "Практик", "Наставник", "Хранитель"][
    score
  ];
  return (
    <main>
      <header>
        <strong>
          <img src="/icon.svg" width="36" height="36" alt="" /> Казна
        </strong>
        <small>●　Anvil · 31337</small>
        <select
          aria-label="Участник"
          disabled={busy}
          value={provider ? "" : account}
          onChange={(e) => {
            setProvider(undefined);
            setAccount(e.target.value as Address);
            fail("");
          }}
        >
          {provider && <option value="">MetaMask · {short(account)}</option>}
          {accounts.map((a, i) => (
            <option key={a} value={a}>
              Демо {i + 1} · {short(a)}
            </option>
          ))}
        </select>
        {preview ? (
          <small>Тестовая сеть · {rpcPort}</small>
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
          <nav className="workspace">
            <div className="switcher">
              {["Обзор", "План", "Аналитика", "Практика"].map((name) => (
                <button
                  key={name}
                  aria-pressed={screen === name}
                  onClick={() => setScreen(name)}
                >
                  {name}
                </button>
              ))}
            </div>
            <select
              hidden={screen === "Практика"}
              aria-label="Казна"
              value={index}
              onChange={(e) => {
                select(+e.target.value);
                search("");
                filterEvents("");
              }}
            >
              {vaults.map((v, i) => (
                <option key={v} value={i}>
                  Казна №{i + 1} · {short(v)}
                </option>
              ))}
            </select>
            <button
              hidden={screen === "Практика"}
              onClick={() => show("Новая казна")}
            >
              ＋ Новая казна
            </button>
          </nav>
          <Practice active={screen === "Практика"} />
          {screen !== "Практика" && (
            <Notifications
              key={vault + account}
              data={d}
              now={now}
              onHistory={showHistory}
            />
          )}
          {analytics && !d.movements && (
            <p role="status">Загружаем даты операций…</p>
          )}
          {analytics && d.movements && (
            <Analytics
              key={vault}
              movements={d.movements}
              today={d.today}
              vault={vault}
            />
          )}
          {screen === "План" && (
            <Plan
              key={vault}
              data={d}
              onOverview={() => {
                setTab("Заявки");
                setScreen("Обзор");
              }}
            />
          )}
          <div className="grid" hidden={screen !== "Обзор"}>
            <section className="hero">
              <svg className="seal" viewBox="0 0 220 176" aria-hidden="true">
                <defs>
                  <linearGradient id="face" x2="0.85" y2="1">
                    <stop stopColor="#d2cdff" />
                    <stop offset="1" stopColor="#7563ef" />
                  </linearGradient>
                  <linearGradient id="rim">
                    <stop stopColor="#6956d5" />
                    <stop offset=".48" stopColor="#bcb5ff" />
                    <stop offset=".51" stopColor="#584cc3" />
                    <stop offset="1" stopColor="#8573ff" />
                  </linearGradient>
                </defs>
                {[44, 22, 0].map((dy, index) => (
                  <g key={dy} transform={"translate(0 " + dy + ")"}>
                    <path
                      d="M25 57v13q0 6 8 10l67 35q10 5 20 0l67-35q8-4 8-10V57Z"
                      fill="url(#rim)"
                    />
                    <path
                      d="M33 48 100 13Q110 8 120 13L187 48Q203 57 187 66L120 101Q110 106 100 101L33 66Q17 57 33 48Z"
                      fill={index === 2 ? "url(#face)" : "#4940a4"}
                      stroke="#d7d0ff"
                    />
                  </g>
                ))}
                <path
                  d="M74 56 110 37 146 56 110 75Z"
                  stroke="#382f8f"
                  strokeWidth="8"
                  fill="none"
                  strokeLinejoin="round"
                />
                <circle
                  cx="163"
                  cy="106"
                  r="24"
                  fill="#a2f5cc"
                  stroke="#2e276e"
                  strokeWidth="4"
                />
                <path
                  d="m153 106 7 7 14-15"
                  stroke="#1b2851"
                  strokeWidth="5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                />
              </svg>
              <span>Баланс команды</span>
              <h1>
                {formatEther(d.balance)} <em>ETH</em>
              </h1>
              <p>
                Потрачено сегодня　{formatEther(d.spent)} /{" "}
                {d.limit ? money(d.limit) : "без лимита"}
              </p>
              <progress
                aria-label="Расход дневного лимита"
                max={Number(d.limit) || 1}
                value={d.limit ? Math.min(Number(d.limit), Number(d.spent)) : 0}
              />
              <div>
                <button
                  className="primary"
                  disabled={!member}
                  onClick={() => {
                    setKind(0);
                    setInputValue("");
                    show("Новая заявка");
                  }}
                >
                  ＋ Новая заявка
                </button>{" "}
                <button onClick={() => show("Пополнение")}>Пополнить</button>
              </div>
            </section>
            <section className="owners">
              <h2>
                Владельцы{" "}
                <b>
                  {String(d.threshold)} из {d.owners.length}
                </b>
              </h2>
              {d.owners.map((a, i) => (
                <details key={a}>
                  <summary>
                    <span className="avatar">{i + 1}</span> {short(a)}{" "}
                    {a === actor && <small> · Вы</small>}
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
          <div className="grid" hidden={screen !== "Обзор"}>
            <article>
              <nav>
                {["Заявки", "Ждут меня", "История"].map((x) => (
                  <button
                    key={x}
                    className={tab === x ? "active" : ""}
                    aria-pressed={tab === x}
                    onClick={() => setTab(x)}
                  >
                    {x}
                    {x === "Ждут меня" && (
                      <span className="badge" aria-hidden="true">
                        {pending.length}
                      </span>
                    )}
                  </button>
                ))}
              </nav>
              {history && (
                <section className="journal">
                  <input
                    type="search"
                    aria-label="Поиск по истории"
                    placeholder="№ заявки, адрес или описание"
                    value={query}
                    onChange={(e) => search(e.target.value)}
                  />
                  <select
                    aria-label="Событие"
                    value={eventType}
                    onChange={(e) => filterEvents(e.target.value)}
                  >
                    <option value="">Все события</option>
                    {Object.entries(labels).map(([key, title]) => (
                      <option key={key} value={key}>
                        {title}
                      </option>
                    ))}
                  </select>
                  <span role="status">
                    {journal.length
                      ? "Событий — " + journal.length
                      : "Совпадений нет"}
                  </span>
                  {(query || eventType) && (
                    <button
                      onClick={() => {
                        search("");
                        filterEvents("");
                      }}
                    >
                      Сбросить
                    </button>
                  )}
                </section>
              )}
              {history &&
                !eventType &&
                /^№?\d+$/.test(needle) &&
                journal.length > 0 && (
                  <VoteHistory
                    key={vault + needle}
                    events={journal.slice().reverse()}
                  />
                )}
              {history
                ? journal.map((e) => {
                    const request =
                      "id" in e.args ? requestsById.get(e.args.id) : undefined;
                    return (
                      <section key={e.transactionHash + e.logIndex}>
                        <b>Блок {String(e.blockNumber)}</b>
                        {labels[e.eventName]}{" "}
                        {"id" in e.args
                          ? "№" + (e.args.id + 1n)
                          : money(e.args.amount)}
                        {request && <h2>{request.memo}</h2>}
                        {request?.kind === 0 && (
                          <p>
                            {money(request.value)} ·{" "}
                            {request.categoryName ?? "Перевод"}
                            <br />
                            Получатель　{request.target}
                          </p>
                        )}
                        <p>Участник　{e.args.actor}</p>
                        <details>
                          <summary>Хеш транзакции</summary>
                          <code>{e.transactionHash}</code>
                        </details>
                      </section>
                    );
                  })
                : (tab === "Ждут меня" ? pending : d.requests).map((r) => {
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
                      <section key={String(r.id)} className="request">
                        <b
                          className={
                            r.status === "Исполнена" ||
                            (!r.status && ready && !reason)
                              ? "ok"
                              : ""
                          }
                        >
                          {r.status ||
                            (ready
                              ? reason
                                ? "Порог достигнут"
                                : "Можно исполнить"
                              : "Сбор подписей")}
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
                        {r.kind === 0 && !r.status && (
                          <Forecast
                            value={r.value}
                            balance={d.balance}
                            limit={d.limit}
                            spent={d.spent}
                          />
                        )}
                        <p>
                          Автор　{short(r.author)} · до{" "}
                          {new Date(Number(r.deadline) * 1000).toLocaleString(
                            "ru",
                          )}
                        </p>
                        {!r.status && (
                          <Countdown remaining={r.deadline - now} />
                        )}
                        <p className="votes">
                          Подписи　{String(r.votes)}
                          {!r.status && " · требуется " + d.threshold}
                          {!r.status && (
                            <span aria-hidden="true">
                              {d.owners
                                .slice(0, Number(d.threshold))
                                .map((a, i) => (
                                  <i
                                    key={a}
                                    className={
                                      i < Number(r.votes) ? "filled" : ""
                                    }
                                  />
                                ))}
                            </span>
                          )}
                        </p>
                        <details className="signers">
                          <summary>Кто подписал</summary>
                          {Array.from(r.signers).map((a) => (
                            <p key={a}>
                              <strong>
                                ✓ {a === actor ? "Вы" : "Подпись"}
                              </strong>{" "}
                              <code>{a}</code>
                            </p>
                          ))}
                          {!r.signers.size && <p>Нет подписей</p>}
                          {!r.status &&
                            d.owners
                              .filter((a) => !r.signers.has(a))
                              .map((a) => (
                                <p key={a}>
                                  Без подписи {a === actor ? "· Вы" : ""}{" "}
                                  <code>{a}</code>
                                </p>
                              ))}
                        </details>
                        <button
                          className="trail"
                          onClick={() => showHistory(r.id)}
                        >
                          История заявки №{String(r.id + 1n)} →
                        </button>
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
              {tab === "Ждут меня" && !pending.length && (
                <section>
                  {member
                    ? "Нет заявок, которым нужна ваша подпись."
                    : "Подписывать заявки могут только владельцы казны."}
                </section>
              )}
              {tab === "Заявки" && !d.requests.length && (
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
              <section className="quests" aria-label="Достижения">
                <nav aria-label="Режим достижений">
                  <button
                    aria-pressed={personal}
                    onClick={() => setPersonal(true)}
                  >
                    Мои значки
                  </button>
                  <button
                    aria-pressed={!personal}
                    onClick={() => setPersonal(false)}
                  >
                    Команда
                  </button>
                </nav>
                <div className="rank" aria-live="polite">
                  <svg viewBox="0 0 48 48" width="56" aria-hidden="true">
                    <circle
                      cx="24"
                      cy="24"
                      r="20"
                      fill="none"
                      stroke="#dedaf9"
                      strokeWidth="4"
                    />
                    <circle
                      cx="24"
                      cy="24"
                      r="20"
                      fill="none"
                      stroke="#5d4adc"
                      strokeWidth="4"
                      transform="rotate(-90 24 24)"
                      pathLength="4"
                      strokeDasharray={score + " 4"}
                    />
                    <text
                      x="24"
                      y="29"
                      textAnchor="middle"
                      fill="#4532ac"
                      fontSize="16"
                    >
                      ✦
                    </text>
                  </svg>
                  <div>
                    <h2>
                      {personal
                        ? level
                        : score === 4
                          ? "Совет экспертов"
                          : "Миссии команды"}
                    </h2>
                    <span>{personal ? short(actor) : "Общий прогресс"}</span>
                  </div>
                  <b>{score} / 4</b>
                </div>
                {goals.map(([name, desc, done]) => (
                  <div key={name} className={done ? "quest done" : "quest"}>
                    <strong>
                      <span aria-label={done ? "Получено" : "В процессе"}>
                        {done ? "✓" : "◇"}
                      </span>
                      {name}
                    </strong>
                    <p>{desc}</p>
                  </div>
                ))}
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
                          onChange={(e) => {
                            setKind(+e.target.value);
                            setInputValue("");
                          }}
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
                        <input
                          key={kind}
                          name="value"
                          required
                          onChange={(e) => setInputValue(e.target.value)}
                        />
                      </label>
                    )}
                    {panel === "Новая заявка" &&
                      kind === 0 &&
                      draftValue > 0n && (
                        <Forecast
                          value={draftValue}
                          balance={d.balance}
                          limit={d.limit}
                          spent={d.spent}
                        />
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
