import test from "node:test";
import assert from "node:assert/strict";
import { forecast } from "./check-budget.mjs";
test("Отключённый лимит оставляет ограничение по балансу", () => {
  assert.deepEqual(forecast(20n, 0n, 80n, 21n), {
    available: 20n,
    shortfall: 1n,
  });
});
test("При снижении лимита доступная сумма не становится отрицательной", () => {
  assert.deepEqual(forecast(100n, 30n, 45n, 2n), {
    available: 0n,
    shortfall: 2n,
  });
});
test("Точная граница и превышение на один wei", () => {
  const n = 10n ** 24n;
  assert.equal(forecast(n, n, 5n, n - 5n).shortfall, 0n);
  assert.equal(forecast(n, n, 5n, n - 4n).shortfall, 1n);
});
