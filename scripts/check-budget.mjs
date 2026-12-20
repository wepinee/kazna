import { readFileSync } from "node:fs";
import {
  createPublicClient,
  http,
  getAddress,
  getContract,
  formatEther,
} from "viem";

export function forecast(balance, limit, spent, amount) {
  const left = limit === 0n ? null : limit > spent ? limit - spent : 0n;
  const available = left === null || balance < left ? balance : left;
  return { available, shortfall: amount > available ? amount - available : 0n };
}
export async function auditBudget(client, address) {
  const { abi } = JSON.parse(
    readFileSync("out/Treasury.sol/Treasury.json", "utf8"),
  );
  const t = getContract({ address, abi, client });
  const { number: blockNumber, timestamp } = await client.getBlock();
  const at = { blockNumber };
  const day = timestamp / 86400n;
  const [balance, limit, spent, threshold, epoch, events] = await Promise.all([
    client.getBalance({ address, ...at }),
    t.read.limit(at),
    t.read.spent([day], at),
    t.read.threshold(at),
    t.read.epoch(at),
    client.getContractEvents({
      address,
      abi,
      fromBlock: 0n,
      toBlock: blockNumber,
      strict: true,
    }),
  ]);
  const ids = events
    .filter((e) => e.eventName === "Created")
    .map((e) => e.args.id);
  const requests = new Map(
    await Promise.all(ids.map(async (id) => [id, await t.read.get([id], at)])),
  );
  const executed = events.filter(
    (e) => e.eventName === "Executed" && requests.get(e.args.id).kind === 0,
  );
  let actual = 0n;
  for (const e of executed.reverse()) {
    const block = await client.getBlock({ blockHash: e.blockHash });
    if (block.timestamp / 86400n !== day) break;
    actual += requests.get(e.args.id).value;
  }
  if (actual !== spent)
    throw Error("Сумма исполненных переводов не совпадает с дневным счётчиком");
  const ready = [...requests.values()].filter(
    (r) =>
      r.kind === 0 &&
      r.epoch === epoch &&
      !r.closed &&
      r.votes >= threshold &&
      r.deadline > timestamp,
  );
  const total = ready.reduce((sum, r) => sum + r.value, 0n);
  return {
    day,
    blockNumber,
    spent,
    limit,
    balance,
    total,
    count: ready.length,
    ...forecast(balance, limit, spent, total),
  };
}

if (import.meta.main) {
  const [address, port = "8545"] = process.argv.slice(2);
  if (!address || !/^\d{1,5}$/.test(port))
    throw Error("Укажите адрес казны и порт локальной сети");
  const client = createPublicClient({
    transport: http("http://127.0.0.1:" + port, { retryCount: 0 }),
  });
  if ((await client.getChainId()) !== 31337)
    throw Error("Выберите локальный Anvil");
  const r = await auditBudget(client, getAddress(address));
  const eth = (n) => formatEther(n) + " ETH";
  console.log(
    "Дата блока UTC",
    new Date(Number(r.day) * 86400000).toISOString().slice(0, 10),
    "· Блок",
    String(r.blockNumber),
  );
  console.log(
    "Потрачено",
    eth(r.spent),
    "· Лимит",
    r.limit ? eth(r.limit) : "отключён",
  );
  console.log(
    "Доступно",
    eth(r.available),
    "· Платежей с кворумом",
    r.count,
    "· На сумму",
    eth(r.total),
  );
  console.log("Дефицит при исполнении всех таких платежей", eth(r.shortfall));
}
