import { parseEther } from "viem";

// Only called on a fresh isolated Anvil process launched by npm run dashboard.
export function concert({
  client,
  wallet,
  mine,
  accounts,
  treasury,
  abi,
  now,
}) {
  const rows = [
    ["0.9", "0.18", 1, "Макет афиши"],
    ["0.25", "0.32", 3, "Аренда площадки"],
    ["0.5", "0.12", 2, "Хостинг сайта"],
    ["0.35", "0.42", 4, "Аренда проектора"],
    ["0.7", "0.25", 1, "Печать буклетов"],
    ["0.15", "0.21", 3, "Материалы для встречи"],
    ["0.45", "0.16", 2, "Настройка трансляции"],
  ];
  const [account, second] = accounts;
  const write = async (actor, functionName, args) =>
    mine(
      await wallet.writeContract({
        address: treasury,
        abi,
        account: actor,
        functionName,
        args,
      }),
    );
  const midnight = Math.floor(now / 86400) * 86400;
  return async (ago) => {
    const index = 6 - ago;
    const [income, expense, category, memo] = rows[index];
    const time = index === 6 ? now : midnight - (6 - index) * 86400 + 46800;
    await client.request({
      method: "evm_setNextBlockTimestamp",
      params: [time],
    });
    await mine(
      await wallet.sendTransaction({
        account,
        to: treasury,
        value: parseEther(income),
      }),
    );
    await write(account, "proposePayment", [
      accounts[3 + (index % 2)],
      parseEther(expense),
      BigInt(time + 3600),
      memo,
      category,
    ]);
    await write(second, "sign", [BigInt(index)]);
    await write(account, "execute", [BigInt(index)]);
    if (ago) return;
    await write(account, "proposePayment", [
      accounts[4],
      parseEther("0.2"),
      BigInt(now + 86400),
      "Дизайн афиши",
      1,
    ]);
    await write(account, "proposePayment", [
      accounts[3],
      parseEther("0.64"),
      BigInt(now + 172800),
      "Монтаж сцены",
      3,
    ]);
    await write(second, "sign", [BigInt(rows.length + 1)]);
    await write(second, "proposePayment", [
      accounts[4],
      parseEther("0.44"),
      BigInt(now + 259200),
      "Звуковое оборудование",
      4,
    ]);
    await write(account, "sign", [BigInt(rows.length + 2)]);
  };
}
