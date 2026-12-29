import { useState, useEffect, useMemo, useRef } from "react";
import { createRoot } from "react-dom/client";
import Spending from "./Spending";
import Analytics from "./Analytics";
import Plan from "./Plan";
import Practice from "./Practice";
import { Countdown, Notifications, VoteHistory, updateVotes } from "./Activity";
import {
  type Address,
  UserRejectedRequestError,
  parseEventLogs,
  createWalletClient,
  isAddress,
  custom,
  getContract,
  getAddress,
  zeroAddress,
  parseEther,
  formatEther,
} from "viem";
import {
  chain,
  dashboard,
  preview,
  rpcPort,
  localTransport,
  createRpc,
  type Rpc,
  online,
  logReader,
} from "./network";
import {
  useWalletConnection,
  WalletButtons,
  type WalletName,
  type ConnectedWallet,
} from "./Wallets";
import { Sepolia, DeploymentInfo, type Deployment } from "./Sepolia";
import { abi, factory } from "./abi";
import "./style.css";

const daysByHash = new Map<Address, number>();
async function blockDay(rpc: Rpc, hash: Address) {
  const cached = daysByHash.get(hash);
  if (cached !== undefined) return cached;
  const day = Number(
    (await rpc.getBlock({ blockHash: hash })).timestamp / 86400n,
  );
  if (daysByHash.size >= 1024) daysByHash.clear();
  daysByHash.set(hash, day);
  return day;
}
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
const makeEvents = (rpc: Rpc, address: Address) =>
  logReader((fromBlock, toBlock) =>
    rpc.getContractEvents({
      address,
      abi,
      fromBlock,
      toBlock,
      strict: true,
    }),
  );
async function load(
  rpc: Rpc,
  address: Address,
  account: Address,
  categories: boolean,
  analytics: boolean,
  blockNumber: bigint,
  fromBlock: bigint,
  readEvents: ReturnType<typeof makeEvents>,
) {
  const t = getContract({ address, abi, client: rpc });
  const at = { blockNumber };
  const events = await readEvents(fromBlock, blockNumber);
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
            blockDay(rpc, e.blockHash).then((day) => ({
              day,
              deposit,
              payment,
            })),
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
  names = [],
  deployment,
}: {
  names?: string[];
  deployment?: Deployment;
  address: Address;
  accounts: Address[];
  teamChanges?: boolean;
  categories?: boolean;
}) {
  const [demo, setDemo] = useState(accounts[0]);
  const { connectWallet, progress: connectionProgress } = useWalletConnection();
  const [connection, setConnection] = useState<ConnectedWallet | undefined>(
    deployment,
  );
  const account = connection?.account ?? demo;
  const provider = connection?.provider;
  const [rpc] = useState(() => deployment?.rpc ?? createRpc());
  const [vaults, setVaults] = useState<Address[]>([]),
    [index, select] = useState(0);
  const vault = vaults[index];
  const [empty, setEmpty] = useState(false);
  const [tx, setTx] = useState<Address>();
  const created = useRef<Address | undefined>(undefined);
  const launches = useMemo(
    () =>
      logReader((fromBlock, toBlock) =>
        rpc.getContractEvents({
          address,
          abi: factory,
          eventName: "Launched",
          fromBlock,
          toBlock,
          strict: true,
        }),
      ),
    [address, rpc],
  );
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
    transport: provider ? custom(provider, { retryCount: 0 }) : localTransport,
  });
  useEffect(() => {
    let live = true;
    let loading = false;
    let previous: Address | undefined;
    let reader: ReturnType<typeof makeEvents>;
    let lastBlock: bigint | undefined;
    async function sync() {
      if (loading) return;
      loading = true;
      try {
        const block = await rpc.getBlockNumber({ cacheTime: 0 });
        if (!live || (online && lastBlock === block)) return;
        const logs = await launches(deployment?.fromBlock ?? 0n, block);
        if (!live) return;
        const list = logs.map((e) => e.args.treasury);
        if (created.current) {
          const next = list.indexOf(created.current);
          if (next < 0) return;
          created.current = undefined;
          select(next);
          if (index !== next) return;
        }
        setEmpty(!list.length);
        if (!list.length) {
          setVaults([]);
          setData(undefined);
          return;
        }
        if (!list[index]) {
          select(0);
          return;
        }
        if (previous !== list[index]) {
          previous = list[index];
          reader = makeEvents(rpc, previous);
        }
        const result = await load(
          rpc,
          list[index],
          account,
          categories,
          analytics,
          block,
          logs[index].blockNumber,
          reader,
        );
        lastBlock = block;
        if (live) {
          setVaults(list);
          setData(result);
        }
      } catch {
        if (live)
          fail(
            online
              ? "Не удалось обновить казну. Проверьте подключение кошелька к Sepolia."
              : "Нет связи с казной. Проверьте Anvil и обновите страницу.",
          );
      } finally {
        loading = false;
      }
    }
    sync();
    const timer = setInterval(sync, online ? 12000 : 4000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [
    account,
    index,
    tick,
    address,
    categories,
    analytics,
    deployment,
    launches,
    rpc,
  ]);
  useEffect(() => {
    if (!provider || online) return;
    function reset() {
      setConnection(undefined);
      setDemo(accounts[0]);
      show("");
      fail(
        "Связь с кошельком сброшена. Выбран Демо 1. Подключите кошелёк заново.",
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
  async function perform(task: () => Promise<unknown>) {
    wait(true);
    fail("");
    setTx(undefined);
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
  async function connect(name: WalletName) {
    setConnection(await connectWallet(name));
  }
  const t = getContract({ address: vault ?? zeroAddress, abi, client: wallet });
  async function confirmTx(hash: Promise<Address>) {
    const sent = await hash;
    if (online) setTx(sent);
    const receipt = await rpc.waitForTransactionReceipt({
      hash: sent,
      pollingInterval: online ? 4000 : 200,
      timeout: online ? 180000 : 60000,
    });
    if (receipt.status !== "success") throw Error("Контракт отклонил операцию");
    return receipt;
  }
  async function submit(f: FormData) {
    const field = (k: string) => String(f.get(k) ?? "").trim();
    if (panel === "Новая казна") {
      const raw = field("team").split(/[\s,]+/);
      if (raw.length < 2 || raw.length > 20)
        throw Error("Укажите от 2 до 20 владельцев.");
      if (raw.some((a) => !isAddress(a) || a === zeroAddress))
        throw Error("Проверьте адреса владельцев.");
      const team = raw.map((x) => getAddress(x));
      if (new Set(team).size !== team.length)
        throw Error("Адреса владельцев не должны повторяться.");
      const required = BigInt(field("threshold"));
      if (required < 2n || required > BigInt(team.length))
        throw Error("Порог должен быть от 2 до числа владельцев.");
      if (!team.includes(getAddress(account)))
        throw Error("Добавьте свой адрес в состав");
      const receipt = await confirmTx(
        wallet.writeContract({
          address,
          abi: factory,
          functionName: "create",
          args: [team, required, amount(field("limit"))],
        }),
      );
      created.current = parseEventLogs({
        abi: factory,
        eventName: "Launched",
        logs: receipt.logs,
      })[0]?.args.treasury;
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
        <strong>Казна</strong>
        {deployment ? (
          <>
            <small>Ethereum Sepolia · 11155111</small>
            <span title={account}>
              {deployment.name} · {short(account)}
            </span>
            <button disabled={busy} onClick={() => location.reload()}>
              Сменить кошелёк
            </button>
          </>
        ) : (
          <>
            <small>●　Anvil · 31337</small>
            <select
              aria-label="Участник"
              disabled={busy}
              value={provider ? "" : account}
              onChange={(e) => {
                setConnection(undefined);
                setDemo(e.target.value as Address);
                show("");
                fail("");
              }}
            >
              {connection && (
                <option value="">
                  {connection.name} · {short(account)}
                </option>
              )}
              {accounts.map((a, i) => (
                <option key={a} value={a}>
                  Демо {i + 1} · {short(a)}
                </option>
              ))}
            </select>
            {preview ? (
              <small>Тестовая сеть · {rpcPort}</small>
            ) : (
              <WalletButtons
                busy={busy}
                connect={(name) => perform(() => connect(name))}
              />
            )}
          </>
        )}
      </header>
      {deployment?.backup && (
        <p role="status">
          Читаем Sepolia через PublicNode. Подпись и отправка остаются в{" "}
          {deployment.name}.
        </p>
      )}
      {deployment && <DeploymentInfo deployment={deployment} />}
      {tx && (
        <p>
          <a
            target="_blank"
            rel="noreferrer"
            href={"https://sepolia.etherscan.io/tx/" + tx}
          >
            Транзакция в Etherscan ↗
          </a>
        </p>
      )}
      {error && (
        <p role="alert">
          {error} <button onClick={() => fail("")}>Закрыть</button>
        </p>
      )}
      {connectionProgress ?? (busy && <p role="status">Ждём подтверждения…</p>)}
      {panel === "Новая казна" && (
        <div className="overlay">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              perform(() => submit(f));
            }}
          >
            <fieldset disabled={busy}>
              <h2>Новая казна</h2>
              {error && <p role="alert">{error}</p>}
              {online && (
                <p>
                  Добавьте хотя бы ещё один адрес участника. Для голосования
                  каждому владельцу понадобится Sepolia ETH.
                </p>
              )}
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
                  max="20"
                  defaultValue="2"
                  required
                />
              </label>
              <label>
                Лимит в ETH, 0 отключает ограничение
                <input
                  name="limit"
                  defaultValue={online ? "0,01" : "1"}
                  required
                />
              </label>
              <button className="primary">
                {busy ? "Ждём подтверждения…" : "Подтвердить"}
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
            </fieldset>
          </form>
        </div>
      )}
      {!d ? (
        empty ? (
          <section className="start">
            <h2>У фабрики пока нет казн</h2>
            <p>Создайте первую казну и укажите публичные адреса владельцев.</p>
            <button
              className="primary"
              disabled={busy}
              onClick={() => show("Новая казна")}
            >
              ＋ Новая казна
            </button>
          </section>
        ) : (
          <p>Читаем события сети…</p>
        )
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
                  Казна №{i + 1} · {names[i] ?? short(v)}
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
                {online && (
                  <p>
                    <a
                      target="_blank"
                      rel="noreferrer"
                      href={"https://sepolia.etherscan.io/address/" + vault}
                    >
                      Казна в Etherscan ↗
                    </a>
                  </p>
                )}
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
          {panel && panel !== "Новая казна" && (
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
                      <p>После исполнения все открытые заявки утратят силу.</p>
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
                        {kind === REMOVE ? "Кого исключить" : "Кого заменить"}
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
                {panel === "Новая заявка" && kind === 0 && draftValue > 0n && (
                  <Forecast
                    value={draftValue}
                    balance={d.balance}
                    limit={d.limit}
                    spent={d.spent}
                  />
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
if (online) {
  root.render(
    <Sepolia>
      {(deployment) => (
        <App
          address={deployment.address}
          accounts={[]}
          deployment={deployment}
          categories
          teamChanges
        />
      )}
    </Sepolia>,
  );
} else
  fetch("/network.json")
    .then((r) => r.json())
    .then((config) => root.render(<App {...config} />))
    .catch(() =>
      root.render(<p>Запустите npm run dev для создания демосети.</p>),
    );
