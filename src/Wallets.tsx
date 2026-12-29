import { useState } from "react";
import {
  createWalletClient,
  custom,
  getAddress,
  InternalRpcError,
  ResourceUnavailableRpcError,
  UnauthorizedProviderError,
  type EIP1193Provider,
} from "viem";
import { chain, online } from "./network";

const wallets = {
  MetaMask: "io.metamask",
  Zerion: "io.zerion.wallet",
  "Rabby Wallet": "io.rabby",
};
export type WalletName = keyof typeof wallets;
const names = Object.keys(wallets) as WalletName[];
const announced = new Map<WalletName, EIP1193Provider>();

function isProvider(value: unknown): value is EIP1193Provider {
  const p = value as Partial<EIP1193Provider> | undefined;
  return (
    typeof p?.request === "function" &&
    typeof p.on === "function" &&
    typeof p.removeListener === "function"
  );
}

// EIP-6963. Объявление расширения не запрашивает доступ к аккаунтам.
window.addEventListener("eip6963:announceProvider", (event) => {
  const detail = (event as CustomEvent).detail;
  const name = names.find((key) => wallets[key] === detail?.info?.rdns);
  if (name && !announced.has(name) && isProvider(detail.provider))
    announced.set(name, detail.provider);
});
window.dispatchEvent(new Event("eip6963:requestProvider"));

type Injected = EIP1193Provider & {
  providers?: Injected[];
  isMetaMask?: boolean;
  isZerion?: boolean;
  isRabby?: boolean;
};

function findProvider(name: WalletName) {
  const known = announced.get(name);
  if (known) return known;
  const { ethereum, zerionWallet } = window as Window & {
    ethereum?: Injected;
    zerionWallet?: Injected;
  };
  // Старые расширения могут одновременно выставлять свой флаг и isMetaMask.
  const candidates =
    Array.isArray(ethereum?.providers) && ethereum.providers.length
      ? ethereum.providers
      : [ethereum];
  for (const p of [zerionWallet, ...candidates]) {
    if (!p || !isProvider(p) || names.some((key) => announced.get(key) === p))
      continue;
    const detected =
      p === zerionWallet || p.isZerion
        ? "Zerion"
        : p.isRabby
          ? "Rabby Wallet"
          : p.isMetaMask
            ? "MetaMask"
            : undefined;
    if (detected === name) return p;
  }
  throw Error(
    `Не удалось найти ${name}. Включите расширение для этого сайта и обновите страницу.`,
  );
}

const stages = {
  eth_accounts: "проверить доступ к адресу",
  eth_requestAccounts: "получить разрешение на подключение",
  eth_chainId: "определить сеть",
  wallet_switchEthereumChain: "переключить сеть на Ethereum Sepolia",
};
type ConnectionMethod = keyof typeof stages;

// Повторяем только чтение в том же расширении. Ответы с отказом или
// предупреждением не должны приводить к новому запросу.
export async function connectionRequest<T>(
  name: WalletName,
  method: ConnectionMethod,
  operation: () => Promise<T>,
  interrupted?: Promise<never>,
): Promise<T> {
  const guard = <R,>(task: Promise<R>) =>
    interrupted ? Promise.race([task, interrupted]) : task;
  for (let attempt = 0; ; attempt++) {
    try {
      return await guard(operation());
    } catch (e) {
      if (name !== "Rabby Wallet" || !(e instanceof InternalRpcError)) throw e;
      // Не выводим сырые данные расширения. В них могут быть адреса и параметры RPC.
      const cause = e.cause as {
        message?: string;
        data?: { originalError?: { code?: number } };
      };
      const nested = cause?.data?.originalError?.code;
      const message = cause?.message ?? "";
      const stage = `${name} не смог ${stages[method]} (${method}, ${e.code}).`;
      if (/phish|malicious|blocked|scam|фишинг|заблокир/i.test(message))
        throw Error(
          `${stage} Кошелёк сообщил о блокировке. Закройте окно и не подтверждайте запрос.`,
        );
      if (nested === 4001 || /reject|denied|отклон/i.test(message))
        throw Error("Запрос отклонён в кошельке.");
      if (nested === -32002 || /pending|already processing/i.test(message))
        throw Error(
          `${stage} В Rabby уже есть незавершённый запрос. Закройте его окно.`,
        );
      if (
        attempt === 0 &&
        cause?.data == null &&
        (!message ||
          /^(?:internal(?: json-rpc| rpc)? error|an internal error was received)\.?$/i.test(
            message.trim(),
          )) &&
        (method === "eth_accounts" || method === "eth_chainId")
      ) {
        await guard(
          new Promise<void>((resolve) => window.setTimeout(resolve, 400)),
        );
        continue;
      }
      const hint =
        method === "wallet_switchEthereumChain"
          ? "Проверьте, доступна ли тестовая сеть Ethereum Sepolia в Rabby."
          : "Проверьте, разблокирован ли Rabby и нет ли в нём незавершённого запроса.";
      throw Error(`${stage} ${hint}`);
    }
  }
}

type Step = <T>(
  method: ConnectionMethod,
  label: string,
  operation: () => Promise<T>,
) => Promise<T>;

async function connectWallet(name: WalletName, step: Step) {
  const provider = findProvider(name);
  const wallet = createWalletClient({
    chain,
    transport: custom(provider, { retryCount: 0 }),
  });
  const network = () =>
    step("eth_chainId", `Проверяем сеть в ${name}…`, () => wallet.getChainId());
  const addresses = () =>
    step("eth_accounts", `Проверяем доступ к адресу в ${name}…`, () =>
      wallet.getAddresses(),
    );
  if (!online && (await network()) !== chain.id)
    throw Error(`Выберите локальную сеть Anvil 31337 в ${name}.`);
  // Если Rabby уже разрешил сайту читать адрес, повторный запрос не нужен.
  let allowed = false;
  if (name === "Rabby Wallet") {
    try {
      allowed = (await addresses()).length > 0;
    } catch (e) {
      if (!(e instanceof UnauthorizedProviderError)) throw e;
    }
  }
  if (!allowed) {
    const [requested] = await step(
      "eth_requestAccounts",
      `Разрешите доступ к адресу в окне ${name}.`,
      () => wallet.requestAddresses(),
    );
    if (!requested)
      throw Error(`Кошелёк не предоставил адрес. Выберите аккаунт в ${name}.`);
  }
  if (online && (await network()) !== chain.id)
    await step(
      "wallet_switchEthereumChain",
      `Подтвердите переход в Ethereum Sepolia в ${name}.`,
      () => wallet.switchChain({ id: chain.id }),
    );
  // Во время подтверждения пользователь мог сменить сеть или аккаунт.
  if ((await network()) !== chain.id)
    throw Error(
      `Выберите сеть ${online ? "Ethereum Sepolia" : "Anvil 31337"} в ${name}.`,
    );
  const [active] = await addresses();
  if (!active) throw Error(`Выберите аккаунт в ${name}.`);
  return { name, provider, account: getAddress(active) };
}
export type ConnectedWallet = Awaited<ReturnType<typeof connectWallet>>;

export function useWalletConnection() {
  const [pending, setPending] = useState<{ label: string; stop: () => void }>();

  async function connect(name: WalletName) {
    // У расширения нет команды отмены окна. Ограничиваем каждый шаг отдельно,
    // чтобы поздний ответ не запустил переключение сети или смену аккаунта.
    const step: Step = async (method, label, operation) => {
      const interactive =
        method === "eth_requestAccounts" ||
        method === "wallet_switchEthereumChain";
      let timer: number | undefined;
      const hint = `Закройте окно ${name}, если оно открыто, и повторите подключение.`;
      const interrupted = new Promise<never>((_, reject) => {
        setPending({
          label,
          stop: () => reject(Error(`Ожидание остановлено. ${hint}`)),
        });
        timer = window.setTimeout(
          () => reject(Error(`${name} не ответил. ${hint}`)),
          interactive ? 60000 : 10000,
        );
      });
      try {
        return await connectionRequest(name, method, operation, interrupted);
      } finally {
        window.clearTimeout(timer);
      }
    };
    try {
      return await connectWallet(name, step);
    } catch (e) {
      if (e instanceof ResourceUnavailableRpcError)
        throw Error(
          `В ${name} уже есть запрос. Завершите или закройте его перед повторной попыткой.`,
        );
      throw e;
    } finally {
      setPending(undefined);
    }
  }
  const progress = pending && (
    <>
      <p role="status">{pending.label}</p>
      <button type="button" onClick={pending.stop}>
        Прекратить ожидание
      </button>
    </>
  );
  return { connectWallet: connect, progress };
}

export function WalletButtons({
  busy,
  connect,
}: {
  busy: boolean;
  connect: (name: WalletName) => void;
}) {
  return (
    <div className="wallets" role="group" aria-label="Подключить кошелёк">
      {names.map((name) => (
        <button
          key={name}
          type="button"
          disabled={busy}
          aria-label={`Подключить ${name}`}
          onClick={() => connect(name)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
