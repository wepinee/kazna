import { appendFileSync, readFileSync } from "node:fs";

const lcov = readFileSync(process.argv[2] ?? "lcov.info", "utf8");
const minimum = 75;
let total = 0;
let covered = 0;
for (const record of lcov.split("end_of_record")) {
  if (!/^SF:contracts[\\/]/m.test(record)) continue;
  const found = record.match(/^BRF:(\d+)$/m);
  const hit = record.match(/^BRH:(\d+)$/m);
  if (!found || !hit || Number(hit[1]) > Number(found[1]))
    throw new Error("Некорректная статистика ветвей LCOV");
  total += Number(found[1]);
  covered += Number(hit[1]);
}
if (!total) throw new Error("Отчёт не содержит ветвей контрактов");
const line = `Покрытие ветвей Solidity — ${covered}/${total} (${((100 * covered) / total).toFixed(2)}%). Минимум — ${minimum}%.`;
console.log(line);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + "\n");
if (covered * 100 < total * minimum) process.exitCode = 1;
