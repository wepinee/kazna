import { parseEther, zeroAddress, parseEventLogs } from "viem";

// Each row is a deposit and an approved expense in an isolated Anvil treasury.
const projects = [
  {
    name: "Студия разработки",
    quorum: 3,
    cap: "0.8",
    rows: [
      [27, "1.2", "0.12", 2, "Домен и почта"],
      [22, "0.4", "0.28", 1, "Прототип интерфейса"],
      [16, "0.55", "0.34", 2, "Сервер для сборки"],
      [11, "0.3", "0.45", 4, "Тестовый смартфон"],
      [6, "0.5", "0.18", 2, "Облачное хранилище"],
      [4, "0.24", "0.36", 1, "Макеты мобильной версии"],
      [2, "0.4", "0.15", 3, "Показ прототипа"],
      [1, "0.18", "0.22", 2, "Нагрузочное тестирование"],
    ],
  },
  {
    name: "Медиаклуб",
    quorum: 2,
    cap: "1.2",
    rows: [
      [28, "1.5", "0.68", 4, "Студийный микрофон"],
      [24, "0.35", "0.15", 1, "Логотип клуба"],
      [18, "0.6", "0.42", 3, "Аренда студии"],
      [12, "0.45", "0.28", 4, "Штатив для камеры"],
      [5, "0.25", "0.12", 2, "Архив записей"],
      [3, "0.7", "0.56", 3, "Съёмка интервью"],
      [2, "0.3", "0.17", 1, "Обложки выпусков"],
      [1, "0.45", "0.24", 0, "Транспорт съёмочной группы"],
    ],
  },
];

export async function seedProjects({
  client,
  wallet,
  mine,
  accounts,
  abi,
  now,
  create,
  seedConcert,
}) {
  const day = 86400;
  const midnight = Math.floor(now / day) * day;
  const [a, b, c] = accounts;
  const vaults = [];
  for (const p of projects) {
    const address = await create(p.quorum + 1, p.quorum, p.cap);
    const idOf = (receipt) =>
      parseEventLogs({ abi, logs: receipt.logs, eventName: "Created" })[0].args
        .id;
    const write = (account, functionName, ...args) =>
      wallet
        .writeContract({ address, account, abi, functionName, args })
        .then(mine);
    async function payment(
      actor,
      amount,
      category,
      memo,
      deadline = now + 2 * day,
    ) {
      const receipt = await write(
        actor,
        "proposePayment",
        accounts[5 + category],
        parseEther(amount),
        BigInt(deadline),
        memo,
        category,
      );
      return idOf(receipt);
    }
    const sign = (actor, id) => write(actor, "sign", id);
    async function paid(index, time) {
      const [, income, expense, category, memo] = p.rows[index];
      const owners = [a, b, c, accounts[3]].slice(0, p.quorum + 1);
      const actor = owners[index % owners.length];
      await mine(
        await wallet.sendTransaction({
          account: actor,
          to: address,
          value: parseEther(income),
        }),
      );
      const id = await payment(actor, expense, category, memo, time + 3600);
      for (let j = 1; j < p.quorum; j++)
        await sign(owners[(index + j) % owners.length], id);
      await write(actor, "execute", id);
    }
    vaults.push({ write, payment, paid, sign, idOf });
  }
  for (let ago = 28; ago >= 1; ago--) {
    const time = midnight - ago * day + 43200;
    for (const [i, p] of projects.entries()) {
      const index = p.rows.findIndex((row) => row[0] === ago);
      if (index < 0) continue;
      await client.request({
        method: "evm_setNextBlockTimestamp",
        params: [time + i * 600],
      });
      await vaults[i].paid(index, time);
    }
    if (ago === 2) {
      const club = vaults[1];
      await club.payment(b, "0.23", 3, "Бронь старой студии", time + 3600);
    }
    if (ago <= 6) await seedConcert?.(ago);
  }
  if (seedConcert) await seedConcert(0);
  else
    await client.request({
      method: "evm_setNextBlockTimestamp",
      params: [now],
    });
  const [studio, club] = vaults;
  const cancelled = await studio.payment(
    b,
    "0.48",
    4,
    "Заказ дублирующего монитора",
  );
  await studio.write(b, "cancel", cancelled);
  const review = await studio.payment(
    a,
    "0.32",
    1,
    "Проверка удобства интерфейса",
  );
  await studio.sign(b, review);
  await studio.sign(c, review);
  await studio.write(c, "revoke", review);
  const ready = await studio.payment(c, "0.51", 2, "Аренда сервера на квартал");
  await studio.sign(a, ready);
  await studio.sign(b, ready);
  await studio.payment(c, "0.14", 2, "Продление сертификата", now + 3000);
  await club.payment(a, "0.55", 4, "Комплект света по старым правилам");
  const change = await club.write(
    b,
    "propose",
    3,
    zeroAddress,
    zeroAddress,
    parseEther("0.9"),
    BigInt(now + day),
    "Уменьшить дневной лимит до 0,9 ETH",
  );
  await club.sign(a, club.idOf(change));
  await club.write(b, "execute", club.idOf(change));
  for (const [price, memo] of [
    ["0.58", "Свет для интервью"],
    ["0.47", "Запись подкаста"],
  ]) {
    const id = await club.payment(c, price, price === "0.58" ? 4 : 3, memo);
    await club.sign(b, id);
  }
  await club.payment(b, "0.19", 1, "Титры нового выпуска");
  return projects.map((p) => p.name);
}
