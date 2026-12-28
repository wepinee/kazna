import { useState, useEffect, type ReactNode } from "react";
import {
  type Address,
  type Hash,
  type EIP1193Provider,
  createWalletClient,
  custom,
  formatEther,
  getAddress,
  isHash,
  keccak256,
} from "viem";
import { sepolia } from "viem/chains";
import { factory, creationCode, runtimeHash } from "./abi";
import { getProvider, rpc } from "./network";

const storageKey = "kazna.sepolia.deployment";
const preset = import.meta.env.VITE_SEPOLIA_DEPLOYMENT as string | undefined;
const selected =
  new URLSearchParams(location.search).get("deployment") || preset;
const explorer = "https://sepolia.etherscan.io/";
type Session = { provider: EIP1193Provider; account: Address };
export type Deployment = Session & {
  address: Address;
  fromBlock: bigint;
  hash: Hash;
};

function remember(hash: Hash) {
  const url = new URL(location.href);
  url.searchParams.set("deployment", hash);
  history.replaceState(null, "", url);
  try {
    localStorage.setItem(storageKey, hash);
  } catch {
    /* Ссылка работает и без хранилища. */
  }
}

export function Sepolia({
  children,
}: {
  children: (deployment: Deployment) => ReactNode;
}) {
  const [session, setSession] = useState<Session>();
  const [deployment, open] = useState<Deployment>();
  const [status, wait] = useState("");
  const [error, fail] = useState("");
  const [balance, setBalance] = useState<bigint>();
  const [hash, setHash] = useState(() => {
    if (selected) return selected;
    try {
      return localStorage.getItem(storageKey) || "";
    } catch {
      return "";
    }
  });
  const [showForm, edit] = useState(false);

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

  async function checkDeployment(s: Session, tx: string) {
    if (!isHash(tx))
      throw Error(
        "Введите хеш транзакции развёртывания фабрики (0x и 64 символа).",
      );
    wait("Проверяем транзакцию в Sepolia…");
    const receipt = await rpc.waitForTransactionReceipt({
      hash: tx,
      timeout: 180000,
      pollingInterval: 4000,
    });
    const address = receipt.contractAddress;
    if (receipt.status !== "success" || !address)
      throw Error("Эта транзакция не создала фабрику.");
    const code = await rpc.getCode({ address });
    if (!code || keccak256(code) !== runtimeHash)
      throw Error("Код контракта не совпадает с TreasuryFactory этой версии.");
    if ((await rpc.getChainId()) !== sepolia.id)
      throw Error("Выберите Ethereum Sepolia.");
    remember(tx);
    open({ ...s, address, fromBlock: receipt.blockNumber, hash: tx });
  }

  async function run(action: () => Promise<void>) {
    fail("");
    wait("Ожидаем MetaMask…");
    try {
      await action();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      fail(
        /rejected|denied|отклон/i.test(message)
          ? "Запрос отклонён в MetaMask."
          : /insufficient funds/i.test(message)
            ? "Недостаточно Sepolia ETH для комиссии."
            : /timed out/i.test(message)
              ? "Транзакция ещё не подтверждена. Проверьте её в Etherscan и повторите проверку."
              : message.split("\n")[0],
      );
    } finally {
      wait("");
    }
  }

  async function connect() {
    const provider = getProvider();
    if (!provider)
      throw Error("Откройте сайт в браузере с расширением MetaMask.");
    const wallet = createWalletClient({
      chain: sepolia,
      transport: custom(provider, { retryCount: 0 }),
    });
    await wallet.requestAddresses();
    if ((await wallet.getChainId()) !== sepolia.id)
      await wallet.switchChain({ id: sepolia.id });
    if ((await wallet.getChainId()) !== sepolia.id)
      throw Error("Выберите Ethereum Sepolia в MetaMask.");
    const [active] = await wallet.getAddresses();
    if (!active) throw Error("Выберите аккаунт в MetaMask.");
    const s = { provider, account: getAddress(active) };
    setSession(s);
    if (hash) await checkDeployment(s, hash);
    else setBalance(await rpc.getBalance({ address: s.account }));
  }

  async function deploy(s: Session) {
    const wallet = createWalletClient({
      chain: sepolia,
      account: s.account,
      transport: custom(s.provider, { retryCount: 0 }),
    });
    if ((await wallet.getChainId()) !== sepolia.id)
      throw Error("Выберите Ethereum Sepolia в MetaMask.");
    const funds = await rpc.getBalance({ address: s.account });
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
    await checkDeployment(s, tx);
  }

  if (deployment) return children(deployment);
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
              Используйте тестовый аккаунт MetaMask. Подключение откроет доступ
              к адресу и предложит выбрать сеть Sepolia.
            </p>
            <button
              className="primary"
              disabled={!!status}
              onClick={() => run(connect)}
            >
              Подключить MetaMask
            </button>
          </>
        ) : (
          <fieldset disabled={!!status}>
            <code>{session.account}</code>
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
                {!preset && (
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
        {status && <p role="status">{status}</p>}
        {error && <p role="alert">{error}</p>}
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
