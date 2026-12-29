import { useState, useEffect, type ReactNode } from "react";
import {
  type Address,
  type Hash,
  createWalletClient,
  custom,
  formatEther,
  isHash,
  keccak256,
  TransactionReceiptNotFoundError,
  WaitForTransactionReceiptTimeoutError,
} from "viem";
import { sepolia } from "viem/chains";
import { factory, creationCode, runtimeHash } from "./abi";
import { createRpc, type Rpc } from "./network";
import {
  connectionRequest,
  useWalletConnection,
  WalletButtons,
  type WalletName,
  type ConnectedWallet,
} from "./Wallets";

// Подтверждённое развёртывание команды. Для других хешей читаем квитанцию.
const shared = {
  hash: "0xa08392bf7c5455bc014000a501eb0437a6bbacb1d0b34e1ea997ab660e5888ad",
  address: "0xaf1c563737F0E8A50C64187fFBEbb630caeFB8cd",
  fromBlock: 12429548n,
} as const;
const preset = import.meta.env.VITE_SEPOLIA_DEPLOYMENT || shared.hash;
const requested = new URLSearchParams(location.search).get("deployment");
const setup = requested === "new";
const selected = setup ? "" : requested || preset;
const explorer = "https://sepolia.etherscan.io/";
type Session = ConnectedWallet & { rpc: Rpc };
export type Deployment = Session & {
  backup: boolean;
  address: Address;
  fromBlock: bigint;
  hash: Hash;
};

function remember(hash: Hash) {
  const url = new URL(location.href);
  url.searchParams.set("deployment", hash);
  history.replaceState(null, "", url);
}

export function Sepolia({
  children,
}: {
  children: (deployment: Deployment) => ReactNode;
}) {
  const [session, setSession] = useState<Session>();
  const [deployment, open] = useState<Omit<Deployment, "backup">>();
  const [status, wait] = useState("");
  const [error, fail] = useState("");
  const [balance, setBalance] = useState<bigint>();
  const [hash, setHash] = useState<string>(selected);
  const [showForm, edit] = useState(false);
  const [backup, setBackup] = useState(false);
  const { connectWallet, progress } = useWalletConnection();

  useEffect(() => {
    if (!session) return;
    const { provider } = session;
    const reset = () => location.reload();
    provider.on("accountsChanged", reset);
    provider.on("chainChanged", reset);
    provider.on("disconnect", reset);
    return () => {
      provider.removeListener("accountsChanged", reset);
      provider.removeListener("chainChanged", reset);
      provider.removeListener("disconnect", reset);
    };
  }, [session]);

  async function checkDeployment(s: Session, tx: string, justSent = false) {
    const { rpc } = s;
    if (!isHash(tx))
      throw Error(
        "Введите хеш транзакции развёртывания фабрики (0x и 64 символа).",
      );
    let address: Address = shared.address;
    let fromBlock: bigint = shared.fromBlock;
    if (tx.toLowerCase() !== shared.hash) {
      wait(
        justSent
          ? "Ждём подтверждения новой фабрики в Sepolia…"
          : "Получаем квитанцию фабрики в Sepolia…",
      );
      const receipt = justSent
        ? await rpc.waitForTransactionReceipt({
            hash: tx,
            timeout: 180000,
            pollingInterval: 4000,
          })
        : await rpc.getTransactionReceipt({ hash: tx });
      if (receipt.status !== "success" || !receipt.contractAddress)
        throw Error("Эта транзакция не создала фабрику.");
      address = receipt.contractAddress;
      fromBlock = receipt.blockNumber;
    }
    wait("Проверяем код фабрики в Sepolia…");
    const code = await rpc.getCode({ address });
    if (!code || keccak256(code) !== runtimeHash)
      throw Error("Код контракта не совпадает с TreasuryFactory этой версии.");
    wait(`Проверяем сеть в ${s.name}…`);
    if (
      (await connectionRequest(s.name, "eth_chainId", () =>
        rpc.getChainId(),
      )) !== sepolia.id
    )
      throw Error("Выберите Ethereum Sepolia.");
    remember(tx);
    open({ ...s, address, fromBlock, hash: tx });
  }

  async function run(action: () => Promise<void>) {
    fail("");
    wait("Ожидаем подтверждения в кошельке…");
    try {
      await action();
    } catch (e) {
      if (
        e instanceof TransactionReceiptNotFoundError ||
        e instanceof WaitForTransactionReceiptTimeoutError
      ) {
        fail(
          "Квитанция пока недоступна. Сверьте хеш в Etherscan и нажмите «Открыть фабрику» ещё раз.",
        );
        return;
      }
      const message = e instanceof Error ? e.message : String(e);
      fail(
        /rejected|denied|отклон/i.test(message)
          ? "Запрос отклонён в кошельке."
          : /insufficient funds/i.test(message)
            ? "Недостаточно Sepolia ETH для комиссии."
            : /timed out|timeout|http request|fetch failed/i.test(message)
              ? "Нет ответа от узла Sepolia. Проверьте подключение и повторите попытку."
              : message.split("\n")[0],
      );
    } finally {
      wait("");
    }
  }

  async function connect(name: WalletName) {
    const connection = await connectWallet(name);
    const s = {
      ...connection,
      rpc: createRpc(connection.provider, () => setBackup(true)),
    };
    setSession(s);
    if (hash) await checkDeployment(s, hash);
    else setBalance(await s.rpc.getBalance({ address: s.account }));
  }

  async function deploy(s: Session) {
    const wallet = createWalletClient({
      chain: sepolia,
      account: s.account,
      transport: custom(s.provider, { retryCount: 0 }),
    });
    if ((await wallet.getChainId()) !== sepolia.id)
      throw Error(`Выберите Ethereum Sepolia в ${s.name}.`);
    const funds = await s.rpc.getBalance({ address: s.account });
    setBalance(funds);
    if (funds === 0n)
      throw Error(
        "Для комиссии нужны тестовые Sepolia ETH. Пополните адрес через кран.",
      );
    const tx = await wallet.deployContract({
      abi: factory,
      bytecode: creationCode,
    });
    setHash(tx);
    remember(tx);
    await checkDeployment(s, tx, true);
  }

  const notice = backup && (
    <p role="status">
      Читаем Sepolia через PublicNode. Подпись и отправка остаются в{" "}
      {session?.name}.
    </p>
  );
  if (deployment) return children({ ...deployment, backup });
  return (
    <main>
      <header>
        <strong>Казна</strong>
        <small>Ethereum Sepolia · 11155111</small>
      </header>
      <section className="start">
        <h1>Командная казна</h1>
        <p>
          Создавайте заявки на расходы и голосуйте вместе. Перевод можно
          исполнить, когда собрано достаточно подписей.
        </p>
        {!session ? (
          <>
            <p>
              Выберите установленный кошелёк. Разрешите доступ к учебному
              аккаунту и подтвердите переход в Ethereum Sepolia.
            </p>
            <WalletButtons
              busy={!!status}
              connect={(name) => run(() => connect(name))}
            />
          </>
        ) : (
          <fieldset disabled={!!status}>
            <p>
              {session.name} · <code>{session.account}</code>
            </p>
            {balance !== undefined && (
              <p>Баланс кошелька — {formatEther(balance)} Sepolia ETH</p>
            )}
            {hash || showForm ? (
              <>
                <label>
                  Хеш транзакции развёртывания фабрики
                  <input
                    value={hash}
                    placeholder="0x…"
                    onChange={(e) => setHash(e.target.value.trim())}
                  />
                </label>
                {isHash(hash) && (
                  <p>
                    <a
                      href={explorer + "tx/" + hash}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Транзакция в Etherscan ↗
                    </a>
                  </p>
                )}
                <button
                  className="primary"
                  onClick={() => run(() => checkDeployment(session, hash))}
                >
                  Открыть фабрику
                </button>{" "}
                {setup && (
                  <button
                    onClick={() => {
                      edit(false);
                      setHash("");
                      fail("");
                    }}
                  >
                    Назад
                  </button>
                )}
              </>
            ) : (
              <>
                <p>
                  Если команда уже развернула фабрику, откройте ссылку от
                  создателя или укажите хеш транзакции.
                </p>
                <button onClick={() => edit(true)}>Указать хеш</button>
                <h2>Первый запуск</h2>
                <p>
                  Один участник разворачивает TreasuryFactory. Затем он создаёт
                  казну и делится ссылкой. Обе операции требуют подтверждения и
                  комиссии в тестовых ETH.
                </p>
                <p>
                  <a
                    href="https://cloud.google.com/application/web3/faucet/ethereum/sepolia"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Получить тестовые ETH ↗
                  </a>
                </p>
                <button
                  className="primary"
                  onClick={() => run(() => deploy(session))}
                >
                  Развернуть фабрику
                </button>
              </>
            )}
          </fieldset>
        )}
        {progress ?? (status && <p role="status">{status}</p>)}
        {notice}
        {error && <p role="alert">{error}</p>}
        {session && (
          <button
            disabled={!!status && !hash}
            onClick={() => location.reload()}
          >
            Сменить кошелёк
          </button>
        )}
      </section>
    </main>
  );
}

export function DeploymentInfo({ deployment }: { deployment: Deployment }) {
  const [copied, setCopied] = useState(false);
  return (
    <details className="deployment">
      <summary>Фабрика и ссылка для команды</summary>
      <p>
        <a
          href={explorer + "address/" + deployment.address}
          target="_blank"
          rel="noreferrer"
        >
          {deployment.address} ↗
        </a>{" "}
        · Блок {String(deployment.fromBlock)}
      </p>
      <label>
        Ссылка на приложение с этой фабрикой
        <input
          readOnly
          onFocus={(e) => e.target.select()}
          value={location.href}
        />
      </label>
      <button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(location.href);
            setCopied(true);
          } catch {
            setCopied(false);
          }
        }}
      >
        {copied ? "Ссылка скопирована" : "Скопировать ссылку"}
      </button>
    </details>
  );
}
