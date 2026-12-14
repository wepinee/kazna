import { useState } from "react";
import { formatEther } from "viem";
import Spending, { type Payment } from "./Spending";

type Movement = { day: number; deposit: bigint; payment?: Payment };
const date = (day: number) =>
  new Date(day * 86400000).toISOString().slice(0, 10);
const label = (day: number) =>
  date(day).slice(5).split("-").reverse().join(".");
const money = (n: bigint) => formatEther(n) + " ETH";
const height = (n: bigint, peak: bigint) =>
  n === 0n ? "0" : Math.max(1, Number((n * 10000n) / peak) / 100) + "%";

export default function Analytics({
  movements,
  today,
  vault,
}: {
  movements: Movement[];
  today: number;
  vault: string;
}) {
  const [period, choose] = useState(7);
  const [selected, select] = useState<number>();
  const first = today - period + 1;
  const days = Array.from({ length: period }, (_, i) => ({
    day: first + i,
    income: 0n,
    expense: 0n,
    count: 0,
  }));
  const payments: Payment[] = [];
  let income = 0n,
    expense = 0n,
    peak = 0n;
  for (const { day, deposit, payment } of movements) {
    const row = days[day - first];
    if (!row) continue;
    row.income += deposit;
    income += deposit;
    if (payment) {
      row.expense += payment.value;
      expense += payment.value;
      payments.push(payment);
    }
    row.count++;
    if (row.income > peak) peak = row.income;
    if (row.expense > peak) peak = row.expense;
  }
  const current = days[(selected ?? today) - first] ?? days[period - 1];
  function download() {
    const data = [
      "Дата UTC;Поступления ETH;Расходы ETH;Разница ETH;Операции",
      ...days.map((row) =>
        [
          date(row.day),
          ...[row.income, row.expense, row.income - row.expense].map((n) =>
            formatEther(n).replace(".", ","),
          ),
          row.count,
        ].join(";"),
      ),
    ];
    const href = URL.createObjectURL(
      new Blob(["\uFEFF" + data.join("\r\n")], {
        type: "text/csv;charset=utf-8",
      }),
    );
    const link = document.createElement("a");
    link.href = href;
    link.download =
      "kazna-" +
      vault.slice(0, 8) +
      "-" +
      date(first) +
      "_" +
      date(today) +
      ".csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  return (
    <div className="analytics">
      <div className="report-head">
        <div>
          <h2>Движение средств</h2>
          <span>
            {label(first)} — {label(today)} · UTC
          </span>
        </div>
        <div className="switcher">
          {[7, 30].map((n) => (
            <button
              key={n}
              aria-pressed={period === n}
              onClick={() => {
                choose(n);
                select(undefined);
              }}
            >
              {n} дней
            </button>
          ))}
        </div>
        <button onClick={download}>Скачать CSV</button>
      </div>
      <div className="totals">
        {(
          [
            ["Поступления", income],
            ["Расходы", expense],
            ["Изменение за период", income - expense],
          ] as const
        ).map(([name, value]) => (
          <section key={name}>
            <span>{name}</span>
            <strong>{money(value)}</strong>
          </section>
        ))}
      </div>
      <div className="grid">
        <section className="flow">
          <h2>По дням</h2>
          <p>
            <i />
            Поступления　
            <i />
            Расходы
          </p>
          <small>{peak ? money(peak) : "За этот период операций нет"}</small>
          <div className="bars">
            {days.map((r, i) => (
              <button
                key={r.day}
                aria-pressed={current.day === r.day}
                aria-label={
                  date(r.day) +
                  ", поступления " +
                  money(r.income) +
                  ", расходы " +
                  money(r.expense)
                }
                onClick={() => select(r.day)}
              >
                <i style={{ height: height(r.income, peak) }} />
                <i style={{ height: height(r.expense, peak) }} />
                {(period === 7 || i % 6 === 0 || i === period - 1) && (
                  <span>{label(r.day)}</span>
                )}
              </button>
            ))}
          </div>
          <div className="day" aria-live="polite">
            <strong>
              {label(current.day)} · операций {current.count}
            </strong>
            <span>Приход {money(current.income)}</span>
            <span>Расход {money(current.expense)}</span>
          </div>
        </section>
        <Spending
          expanded
          key={period}
          requests={payments}
          executed={new Set(payments.map((p) => p.id))}
        />
      </div>
    </div>
  );
}
