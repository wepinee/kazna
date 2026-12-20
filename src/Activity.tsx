import { useState } from "react";
import { getAddress, type Address } from "viem";
import type { Snapshot } from "./main";

type Entry = Snapshot["events"][number];
const hour = 3600n;

export function updateVotes(group: Set<Address>, event: Entry) {
  if (event.eventName === "Signed") group.add(getAddress(event.args.actor));
  if (event.eventName === "Revoked") group.delete(getAddress(event.args.actor));
}

export function Countdown({ remaining }: { remaining: bigint }) {
  const clock = [remaining / hour, (remaining / 60n) % 60n, remaining % 60n]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
  return (
    <div
      role="timer"
      className={remaining <= hour ? "countdown urgent" : "countdown"}
    >
      До конца голосования · {clock}
    </div>
  );
}

export function Notifications({
  data,
  now,
  onHistory,
}: {
  data: Snapshot;
  now: bigint;
  onHistory: (id: bigint) => void;
}) {
  const [open, setOpen] = useState(false);
  const account = getAddress(data.account);
  const member = data.owners.includes(account);
  const last = new Map<bigint, Entry>();
  for (const event of data.events) {
    if ("id" in event.args) last.set(event.args.id, event);
  }
  const notices = data.requests.flatMap((r) => {
    const involved = getAddress(r.author) === account || r.signed;
    const event = last.get(r.id);
    const reasons: string[] = [];
    if (!r.status && member) {
      if (r.deadline - now <= hour) reasons.push("Осталось не больше часа");
      if (event?.eventName === "Revoked" && involved)
        reasons.push("Подпись отозвана");
      if (r.votes >= data.threshold) reasons.push("Кворум собран");
      else if (!r.signed) reasons.push("Нужна ваша подпись");
    } else if (r.status && involved) reasons.push(r.status);
    return reasons.length
      ? [{ r, reasons, block: event?.blockNumber ?? 0n }]
      : [];
  });
  const active = notices
    .filter((n) => !n.r.status)
    .sort((a, b) => Number(a.r.deadline - b.r.deadline));
  const recent = notices
    .filter((n) => n.r.status)
    .sort((a, b) => Number(b.block - a.block))
    .slice(0, 3);
  const items = [...active, ...recent];
  return (
    <details
      className="notices"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        Уведомления <span className="badge">{items.length}</span>
      </summary>
      {open &&
        (items.length ? (
          items.map(({ r, reasons }) => (
            <button
              key={String(r.id)}
              onClick={(e) => {
                e.currentTarget.closest("details")!.open = false;
                onHistory(r.id);
              }}
            >
              <strong>{reasons.join(" · ")}</strong>№{String(r.id + 1n)} ·{" "}
              {r.memo} →
            </button>
          ))
        ) : (
          <p>Пока нет уведомлений для этого участника.</p>
        ))}
    </details>
  );
}

const actions = {
  Created: "Заявка создана",
  Signed: "Подпись добавлена",
  Revoked: "Подпись отозвана",
  Cancelled: "Заявка отменена",
  Executed: "Заявка исполнена",
  Deposit: "Пополнение",
};

export function VoteHistory({ events }: { events: Entry[] }) {
  const [selected, select] = useState<number>();
  const end = events.length - 1;
  const step = Math.min(selected ?? end, end);
  const current = events[step];
  const votes = new Set<Address>();
  for (let i = 0; i <= step; i++) updateVotes(votes, events[i]);
  return (
    <section className="replay" aria-label="Ход голосования">
      <b>
        Шаг {step + 1} из {events.length}
      </b>
      <h2>Ход голосования</h2>
      <div aria-live="polite">
        <strong>
          {actions[current.eventName]} · блок {String(current.blockNumber)}
        </strong>
        <p>Участник　{current.args.actor}</p>
        <strong>Подписей на этом шаге · {votes.size}</strong>
        {Array.from(votes, (signer) => (
          <code key={signer}>{signer}</code>
        ))}
      </div>
      <div className="replay-controls">
        <button disabled={step === 0} onClick={() => select(step - 1)}>
          ← Назад
        </button>
        <input
          type="range"
          min={0}
          max={end}
          value={step}
          aria-label="Шаг голосования"
          onChange={(e) => select(e.target.valueAsNumber)}
        />
        <button disabled={step === end} onClick={() => select(step + 1)}>
          Далее →
        </button>
      </div>
    </section>
  );
}
