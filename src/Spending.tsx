import { useState } from "react";
import { formatEther, type Address } from "viem";

export type Payment = {
  id: bigint;
  target: Address;
  kind: number;
  memo: string;
  value: bigint;
  categoryName?: string;
};

const eth = (value: bigint) => formatEther(value) + " ETH";
const sum = (items: Payment[]) =>
  items.reduce((total, row) => total + row.value, 0n);
const colors = ["#5949d9", "#007d70", "#b8492e", "#4276b2", "#a55791"];

export default function Spending({
  requests,
  executed,
  expanded = false,
}: {
  requests: Payment[];
  executed: Set<bigint>;
  expanded?: boolean;
}) {
  const [byRecipient, setByRecipient] = useState(false);
  const payments = requests.filter((r) => r.kind === 0 && executed.has(r.id));
  const total = sum(payments);
  const categories = payments.some((r) => r.categoryName);
  const recipients = byRecipient || !categories;
  const groups = new Map<string, Payment[]>();
  for (const payment of payments) {
    const key = recipients
      ? payment.target
      : (payment.categoryName ?? "Прочее");
    const items = groups.get(key) ?? [];
    items.push(payment);
    groups.set(key, items);
  }
  const rows = Array.from(groups, ([key, items]) => ({
    key,
    items,
    value: sum(items),
  })).sort((a, b) => (a.value === b.value ? 0 : a.value > b.value ? -1 : 1));
  return (
    <section className="spending" aria-label="Аналитика расходов">
      <details open={expanded}>
        <summary>
          Расходы команды <strong>{eth(total)}</strong>
        </summary>
        {!total ? (
          <p>
            Пока нет исполненных переводов. Заявки на голосовании в сумму не
            входят.
          </p>
        ) : (
          <>
            <p>
              Исполнено переводов {expanded ? "за период" : "за всё время"} —{" "}
              {payments.length}. Пополнения и изменения правил исключены.
            </p>
            {categories ? (
              <div className="grouping">
                {["По категориям", "По получателям"].map((name, i) => (
                  <button
                    key={name}
                    aria-pressed={byRecipient === !!i}
                    onClick={() => setByRecipient(!!i)}
                  >
                    {name}
                  </button>
                ))}
              </div>
            ) : (
              <strong>По получателям</strong>
            )}
            <div className="distribution" aria-hidden="true">
              {rows.map((row, i) => (
                <div
                  key={row.key}
                  style={{
                    flexGrow: Number(row.value),
                    background: colors[i % colors.length],
                  }}
                />
              ))}
            </div>
            {rows.map(({ key, items, value }, i) => {
              const share = Number((value * 1000n + total / 2n) / total) / 10;
              return (
                <details key={key} className="breakdown">
                  <summary>
                    <span style={{ borderColor: colors[i % colors.length] }}>
                      {recipients ? key.slice(0, 6) + "…" + key.slice(-4) : key}
                    </span>
                    <strong>
                      {eth(value)} ·{" "}
                      {share === 0 ? "<0,1" : share.toLocaleString("ru")} %
                    </strong>
                  </summary>
                  {recipients && <code>{key}</code>}
                  {items.map((item) => (
                    <p key={String(item.id)}>
                      №{String(item.id + 1n)} · {item.memo} — {eth(item.value)}
                      {!recipients && (
                        <>
                          <br />
                          <code>{item.target}</code>
                        </>
                      )}
                    </p>
                  ))}
                </details>
              );
            })}
          </>
        )}
      </details>
    </section>
  );
}
