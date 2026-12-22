import { useState } from "react";

const lessons = [
  [
    "Верните кворум",
    "Для перевода нужны две подписи из трёх. Второй участник отозвал голос. Соберите кворум и проведите платёж.",
  ],
  [
    "Соберите точную сумму",
    "Лимит на день — 1 ETH. Сегодня уже потрачено 0,16 ETH. У всех трёх платежей есть кворум. Используйте весь остаток лимита без превышения.",
  ],
  [
    "Сохраните голоса",
    "Команда одобрила перевод на 0,20 ETH и повышение лимита. На сегодня доступно 0,84 ETH. Выполните обе заявки без повторного сбора подписей.",
  ],
] as const;

// Учебные суммы в сотых долях ETH.
const payments = [
  ["Монтаж сцены", 64],
  ["Звуковое оборудование", 44],
  ["Дизайн афиши", 20],
] as const;
const available = 100 - 16;
const money = (units: number) =>
  (units / 100).toFixed(2).replace(".", ",") + " ETH";

export default function Practice({ active }: { active: boolean }) {
  const [step, setStep] = useState(0);
  const [selected, setSelected] = useState<number[]>([]);
  const [mistakes, setMistakes] = useState(0);
  const [message, setMessage] = useState("");
  const [done, setDone] = useState(false);
  const [paid, setPaid] = useState(false);
  const [invalidated, setInvalidated] = useState(false);
  if (!active) return null;

  const complete = step === lessons.length;
  const progress = step + Number(done);
  const total = payments.reduce(
    (sum, [, value], i) => sum + (selected.includes(i) ? value : 0),
    0,
  );
  function toggle(index: number) {
    setSelected(
      selected.includes(index)
        ? selected.filter((i) => i !== index)
        : [...selected, index],
    );
    setMessage("");
  }
  function check(success: boolean, explanation: string) {
    setDone(success);
    setMessage(explanation);
    if (!success) setMistakes(mistakes + 1);
  }
  function advance(next: number) {
    setStep(next);
    setSelected([]);
    setDone(false);
    setMessage("");
    setPaid(false);
    setInvalidated(false);
    if (next === 0) setMistakes(0);
  }
  return (
    <div className="practice grid" role="region" aria-label="Практика">
      <section className="exercise">
        <small>Тренажёр · без транзакций</small>
        {complete ? (
          <>
            <h2>Командный казначей</h2>
            <p>
              Вы восстановили кворум, распределили дневной лимит и сохранили
              подписи при смене правил.
            </p>
            <strong>
              {mistakes
                ? "Ошибок за раунд — " + mistakes
                : "Все три задачи с первой попытки!"}
            </strong>
            <button className="primary" onClick={() => advance(0)}>
              Пройти ещё раз
            </button>
          </>
        ) : (
          <>
            <h2>{lessons[step][0]}</h2>
            <p>{lessons[step][1]}</p>
            <fieldset disabled={done || invalidated}>
              {step === 0 && (
                <>
                  <strong>Подписей — {1 + selected.length} из 3</strong>
                  {["Автор", "Участник 2", "Участник 3"].map((name, i) => {
                    const signed = i === 0 || selected.includes(i);
                    return (
                      <button
                        className="choice"
                        key={name}
                        disabled={!i}
                        aria-pressed={signed}
                        onClick={() => toggle(i)}
                      >
                        {name}
                        <span>
                          {signed
                            ? "✓ Подписано"
                            : i === 1
                              ? "Подписать снова"
                              : "Подписать"}
                        </span>
                      </button>
                    );
                  })}
                  <button
                    className="primary"
                    onClick={() =>
                      check(
                        selected.length > 0,
                        selected.length
                          ? "Перевод прошёл. Важны действующие подписи разных владельцев в момент исполнения."
                          : "Осталась только подпись автора. Выберите ещё одного владельца.",
                      )
                    }
                  >
                    Провести перевод
                  </button>
                </>
              )}
              {step === 1 && (
                <>
                  <strong>
                    Выбрано {money(total)} из {money(available)}
                  </strong>
                  <progress
                    aria-label="Использовано лимита"
                    max={available}
                    value={Math.min(total, available)}
                  />
                  {payments.map(([name, value], i) => (
                    <button
                      key={name}
                      className="choice"
                      aria-pressed={selected.includes(i)}
                      onClick={() => toggle(i)}
                    >
                      {name}
                      <span>
                        {selected.includes(i) && "✓ "}
                        {money(value)}
                      </span>
                    </button>
                  ))}
                  <button
                    className="primary"
                    onClick={() =>
                      check(
                        total === available,
                        total === available
                          ? "Лимит использован точно. Кворум сам по себе не резервирует деньги."
                          : total > available
                            ? "Превышение на " +
                              money(total - available) +
                              ". Уберите один из платежей."
                            : "Можно распределить ещё " +
                              money(available - total) +
                              ". Попробуйте другую комбинацию.",
                      )
                    }
                  >
                    Проверить сумму
                  </button>
                </>
              )}
              {step === 2 && (
                <>
                  <strong>
                    {invalidated
                      ? "Правила изменились"
                      : paid
                        ? "Перевод прошёл · осталось 0,64 ETH"
                        : "Обе заявки готовы"}
                  </strong>
                  <button
                    className="choice"
                    disabled={paid}
                    onClick={() => setPaid(true)}
                  >
                    Провести платёж<span>{paid ? "✓ Готово" : "0,20 ETH"}</span>
                  </button>
                  <button
                    className="choice"
                    onClick={() => {
                      setInvalidated(!paid);
                      check(
                        paid,
                        paid
                          ? "Сначала прошёл перевод. Новые правила вступили в силу после него."
                          : "Смена лимита аннулировала открытую заявку. Для перевода теперь нужны новая заявка и новые подписи.",
                      );
                    }}
                  >
                    Повысить лимит<span>до 2 ETH</span>
                  </button>
                </>
              )}
            </fieldset>
            <div role="status" className={done ? "answer correct" : "answer"}>
              {message}
            </div>
            {invalidated && (
              <button onClick={() => advance(step)}>Повторить задачу</button>
            )}
            {done && (
              <button className="primary" onClick={() => advance(step + 1)}>
                {progress === lessons.length
                  ? "Показать результат"
                  : "Следующая задача →"}
              </button>
            )}
          </>
        )}
      </section>
      <section className="course">
        <b>
          {progress} / {lessons.length}
        </b>
        <h2>Учебный раунд</h2>
        <progress
          aria-label="Пройдено задач"
          max={lessons.length}
          value={progress}
        />
        {lessons.map(([title], i) => (
          <div
            key={title}
            aria-current={step === i && !done ? "step" : undefined}
          >
            <i>{i < progress ? "✓" : i + 1}</i>
            {title}
          </div>
        ))}
        <p>
          Все суммы и участники учебные. Баланс казны и достижения не меняются.
        </p>
      </section>
    </div>
  );
}
