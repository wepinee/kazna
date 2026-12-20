import assert from "node:assert/strict";
import test from "node:test";
import { replay } from "./check-votes.mjs";
const actor = "0x0000000000000000000000000000000000000001";
const event = (eventName, id = 0n) => ({ eventName, args: { id, actor } });
test("Отзыв и повторная подпись не удваивают голос", () => {
  const ledger = replay(
    ["Created", "Signed", "Revoked", "Signed", "Executed"].map((x) => event(x)),
  );
  assert.deepEqual([...ledger.get(0n)], [[actor, true]]);
});
test("Отзыв действует только на выбранную заявку", () => {
  const ledger = replay([
    event("Created"),
    event("Signed"),
    event("Created", 1n),
    event("Signed", 1n),
    event("Revoked"),
  ]);
  assert.equal(ledger.get(0n).get(actor), false);
  assert.equal(ledger.get(1n).get(actor), true);
});
test("Повреждённая история обнаруживается", () => {
  for (const names of [
    ["Signed"],
    ["Created", "Revoked"],
    ["Created", "Signed", "Signed"],
    ["Created", "Created"],
  ])
    assert.throws(() => replay(names.map((x) => event(x))));
});
