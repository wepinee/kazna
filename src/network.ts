import {
  createPublicClient,
  custom,
  http,
  type EIP1193Provider,
  type EIP1193Parameters,
  type PublicRpcSchema,
} from "viem";
import { foundry, sepolia } from "viem/chains";

export const online = import.meta.env.MODE === "sepolia";
export const chain = online ? sepolia : foundry;
export const preview = import.meta.env.VITE_PREVIEW === true;
export const dashboard = import.meta.env.VITE_DASHBOARD === true;
export const rpcPort = dashboard ? 8550 : preview ? 8546 : 8545;
export const localTransport = http("http://127.0.0.1:" + rpcPort, {
  retryCount: 0,
});

const readMethods = new Set([
  "eth_getCode",
  "eth_blockNumber",
  "eth_getBalance",
  "eth_call",
  "eth_getLogs",
  "eth_getBlockByHash",
  "eth_getBlockByNumber",
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
]);

// Ограничение касается только чтения. Пользователь может подтверждать операции
// в кошельке сколько угодно, запрос на отправку никогда не повторяется здесь.
function sepoliaReads(provider: EIP1193Provider, onBackup?: () => void) {
  const backup = http("https://ethereum-sepolia-rpc.publicnode.com", {
    retryCount: 0,
    timeout: 9000,
    batch: { batchSize: 12, wait: 10 },
  })({ chain: sepolia });
  let useBackup = false;
  return custom(
    {
      async request(args: EIP1193Parameters<PublicRpcSchema>) {
        // Проверяем сеть именно у выбранного кошелька, даже при работе через PublicNode.
        const canSwitch = readMethods.has(args.method);
        if (!canSwitch && args.method !== "eth_chainId")
          throw Error("Метод недоступен для чтения.");
        if (!useBackup || !canSwitch) {
          let timer: number | undefined;
          try {
            const value = await Promise.race([
              provider.request(args),
              new Promise<never>((_, reject) => {
                timer = window.setTimeout(
                  () =>
                    reject(Error("Кошелёк не ответил на запрос к Sepolia.")),
                  4500,
                );
              }),
            ]);
            if (args.method !== "eth_getCode" || (value && value !== "0x"))
              return value;
          } catch (e) {
            const code = (e as { code?: number } | null)?.code;
            if (
              !canSwitch ||
              code === 4001 ||
              code === 4100 ||
              code === 4900 ||
              code === 4901
            )
              throw e;
          } finally {
            window.clearTimeout(timer);
          }
          useBackup = true;
          onBackup?.();
        }
        return backup.request(args);
      },
    },
    { retryCount: 0 },
  );
}

export function createRpc(provider?: EIP1193Provider, onBackup?: () => void) {
  if (online && !provider) throw Error("Сначала подключите кошелёк.");
  const transport = provider
    ? sepoliaReads(provider, onBackup)
    : localTransport;
  return createPublicClient({ chain, transport });
}
export type Rpc = ReturnType<typeof createRpc>;

// Ограничиваем диапазон eth_getLogs. Повторно читаем последние блоки на случай реорганизации.
export function logReader<T>(
  fetchRange: (fromBlock: bigint, toBlock: bigint) => Promise<T[]>,
) {
  let next = 0n;
  let saved: T[] = [];
  return async (start: bigint, end: bigint) => {
    if (!online) return fetchRange(start, end);
    if (next < start || next > end) {
      next = start;
      saved = [];
    }
    const cutoff = end - 16n;
    while (next < cutoff) {
      const startOfChunk = next;
      const until = next + 1999n < cutoff ? next + 1999n : cutoff - 1n;
      const chunk = await fetchRange(next, until);
      // При смене вкладки предыдущий запрос может завершиться позже нового.
      if (next !== startOfChunk) continue;
      saved.push(...chunk);
      next = until + 1n;
    }
    const result = saved.slice();
    return result.concat(await fetchRange(next, end));
  };
}
