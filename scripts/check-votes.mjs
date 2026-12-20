import { readFileSync } from "node:fs";
import { createPublicClient, getAddress, getContract, http } from "viem";

// Only signature events can change the set of voters for a request.
export function replay(events) {
  const votes = new Map();
  for (const { eventName, args } of events) {
    if (!["Created", "Signed", "Revoked"].includes(eventName)) continue;
    const { id, actor } = args;
    if (eventName === "Created") {
      if (votes.has(id)) throw Error("Повтор создания заявки " + id);
      votes.set(id, new Map());
      continue;
    }
    const roster = votes.get(id);
    if (!roster) throw Error("Нет события создания заявки " + id);
    const voter = getAddress(actor);
    const sign = eventName === "Signed";
    if (sign === Boolean(roster.get(voter)))
      throw Error("Неверная последовательность событий заявки " + id);
    roster.set(voter, sign);
  }
  return votes;
}

export async function auditVotes(client, address) {
  const { abi } = JSON.parse(
    readFileSync("out/Treasury.sol/Treasury.json", "utf8"),
  );
  const t = getContract({ address, abi, client });
  const blockNumber = await client.getBlockNumber({ cacheTime: 0 });
  await t.read.teamList({ blockNumber });
  const logs = await client.getContractEvents({
    address,
    abi,
    fromBlock: 0n,
    toBlock: blockNumber,
    strict: true,
  });
  const ledger = replay(logs);
  const rows = [];
  for (const [id, roster] of ledger) {
    const request = await t.read.get([id], { blockNumber });
    const signed = [];
    for (const [member, active] of roster) {
      const approved = await t.read.approved([id, member], { blockNumber });
      if (active !== approved)
        throw Error(
          "Расхождение approved для " + member + " в заявке №" + (id + 1n),
        );
      if (active) signed.push(member);
    }
    if (BigInt(signed.length) !== request.votes)
      throw Error("Расхождение числа подписей в заявке №" + (id + 1n));
    rows.push({ id, signed });
  }
  return { blockNumber, rows };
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
  const vault = getAddress(address);
  const { rows, blockNumber } = await auditVotes(client, vault);
  console.log("Блок", String(blockNumber), "· Проверено заявок", rows.length);
  for (const { id, signed } of rows)
    console.log("№" + (id + 1n), signed.length, signed.join(", "));
}
