import { createPublicClient, custom, http, type EIP1193Provider } from "viem";
import { foundry, sepolia } from "viem/chains";

export const online = import.meta.env.MODE === "sepolia";
export const chain = online ? sepolia : foundry;
export const preview = import.meta.env.VITE_PREVIEW === true;
export const dashboard = import.meta.env.VITE_DASHBOARD === true;
export const rpcPort = dashboard ? 8550 : preview ? 8546 : 8545;
export const getProvider = () =>
  (window as Window & { ethereum?: EIP1193Provider }).ethereum;

// В публичной версии и чтение, и подпись идут через выбранную сеть кошелька.
export const transport = online
  ? custom(
      {
        request: (args: Parameters<EIP1193Provider["request"]>[0]) => {
          const provider = getProvider();
          if (!provider) throw Error("Откройте сайт в браузере с MetaMask.");
          return provider.request(args);
        },
      },
      { retryCount: 0 },
    )
  : http("http://127.0.0.1:" + rpcPort, { retryCount: 0 });
export const rpc = createPublicClient({ chain, transport });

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
