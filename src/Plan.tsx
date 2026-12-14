import { useState } from "react";
import { formatEther } from "viem";

type Payment = {
  id: bigint;
  memo: string;
  kind: number;
  status: string;
  votes: bigint;
  deadline: bigint;
  value: bigint;
  categoryName?: string;
};
type Snapshot = {
  requests: Payment[];
  balance: bigint;
  limit: bigint;
  spent: bigint;
  threshold: bigint;
};

const eth = (amount: bigint) => formatEther(amount) + " ETH";
const sum = (items: Payment[]) => items.reduce((v, r) => v + r.value, 0n);
const width = (amount: bigint, budget: bigint) =>
  budget === 0n ? 0 : Number((amount * 10000n) / budget) / 100;
const date = new Intl.DateTimeFormat("ru", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export default function Plan({
  data,
  onOverview,
}: {
  data: Snapshot;
  onOverview: () => void;
}) {
  const { balance, spent, limit, threshold } = data;
  const open = data.requests
    .filter((r) => r.kind === 0 && !r.status)
    .sort((a, b) => Number(a.deadline - b.deadline));
  const [ids, setIds] = useState<bigint[]>([]);
  const selected = open.filter((r) => ids.includes(r.id));
  const approved = open.filter((r) => r.votes >= threshold);
  const signed = selected.filter((r) => r.votes >= threshold);
  const cap = limit === 0n ? null : spent >= limit ? 0n : limit - spent;
  const available = cap === null || balance < cap ? balance : cap;
  const total = sum(selected);
  const ready = sum(signed);
  const remaining = available - total;
  const scale = total > available ? total : available;
  const missing = selected.length - signed.length;
  const exceeded = remaining < 0n;
  return (
    <div className="plan">
      <div className="report-head">
        <div>
          <h2>План платежей</h2>
          <span>
            Выберите открытые заявки и проверьте, хватит ли средств на все
            сразу.
          </span>
        </div>
        <button onClick={onOverview}>К заявкам →</button>
      </div>
      <div className="grid">
        <section>
          <div className="plan-actions">
            <button
              onClick={() => setIds(open.map((r) => r.id))}
              disabled={!open.length}
            >
              Выбрать все
            </button>
            <button
              onClick={() => setIds(approved.map((r) => r.id))}
              disabled={!approved.length}
            >
              Только с кворумом
            </button>
            <button onClick={() => setIds([])} disabled={!selected.length}>
              Очистить
            </button>
          </div>
          {!open.length && (
            <p>
              Открытых платежей пока нет. Создайте заявку на перевод в обзоре.
            </p>
          )}
          {open.map((r) => {
            const checked = ids.includes(r.id);
            const enough = r.votes >= threshold;
            return (
              <label className="plan-item" key={r.id}>
                <input
                  type="checkbox"
                  checked={checked}
                  aria-label={r.memo}
                  onChange={() =>
                    setIds(
                      checked
                        ? ids.filter((id) => id !== r.id)
                        : [...ids, r.id],
                    )
                  }
                />
                <div>
                  <span>
                    №{String(r.id + 1n)} · {r.categoryName ?? "Перевод"}
                  </span>
                  <h3>{r.memo}</h3>
                  <span>до {date.format(Number(r.deadline) * 1000)}</span>
                </div>
                <div>
                  <strong>{eth(r.value)}</strong>
                  <span className={enough ? "quorum" : ""}>
                    {enough ? "Кворум" : "Подписи"} · {String(r.votes)} из{" "}
                    {String(threshold)}
                  </span>
                </div>
              </label>
            );
          })}
        </section>
        <section
          className="estimate"
          aria-label="Итог плана"
          aria-live="polite"
        >
          <b>
            {selected.length} из {open.length}
          </b>
          <span>Выбрано платежей</span>
          <h2>{eth(total)}</h2>
          <div className="plan-meter" aria-hidden="true">
            <i style={{ width: width(ready, scale) + "%" }} />
            <i style={{ width: width(total - ready, scale) + "%" }} />
            {exceeded && <em style={{ left: width(available, scale) + "%" }} />}
          </div>
          <dl>
            <dt>С кворумом</dt>
            <dd>{eth(ready)}</dd>
            <dt>Ждут подписей</dt>
            <dd>{eth(total - ready)}</dd>
            <dt>На балансе</dt>
            <dd>{eth(balance)}</dd>
            <dt>Остаток лимита</dt>
            <dd>{cap === null ? "Без лимита" : eth(cap)}</dd>
            <dt>Доступно сегодня</dt>
            <dd>{eth(available)}</dd>
          </dl>
          <div className={exceeded ? "result over" : "result"}>
            <strong>
              {exceeded
                ? "Не хватает " + eth(-remaining)
                : "Останется доступно " + eth(remaining)}
            </strong>
            {exceeded && (
              <p>
                {total > balance && cap !== null && total > cap
                  ? "Не хватает средств и превышен дневной лимит."
                  : total > balance
                    ? "Сумма превышает баланс."
                    : "Сумма превышает дневной лимит."}
              </p>
            )}
            {missing > 0 && <p>Ещё нужны подписи по заявкам — {missing}.</p>}
          </div>
          <p>
            Это расчёт без отправки транзакций. Выбор не резервирует средства и
            сбрасывается при выходе из плана. Лимит обновляется в 00:00 UTC.
          </p>
        </section>
      </div>
    </div>
  );
}
