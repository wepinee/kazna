import { spawn, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  http,
  parseEther,
  parseEventLogs,
  zeroAddress,
} from "viem";
import { foundry as chain } from "viem/chains";
import { setTimeout as delay } from "node:timers/promises";
function bin(name) {
  const file =
    "node_modules/@foundry-rs/" +
    name +
    "-" +
    process.platform +
    "-amd64/bin/" +
    name +
    (process.platform === "win32" ? ".exe" : "");
  return existsSync(file) ? file : name;
}
const mode = process.argv[2];
const run = (file, ...args) => execFileSync(file, args, { stdio: "inherit" });
if (mode === "test") {
  run(bin("forge"), "test");
  process.exit(0);
}
run(bin("forge"), "build");
const artifact = (name) =>
  JSON.parse(readFileSync("out/Treasury.sol/" + name + ".json", "utf8"));
const { abi } = artifact("Treasury");
const { abi: factory, bytecode } = artifact("TreasuryFactory");
mkdirSync("src", { recursive: true });
writeFileSync(
  "src/abi.ts",
  "export const abi=" +
    JSON.stringify(abi) +
    " as const; export const factory=" +
    JSON.stringify(factory) +
    " as const",
);
if (mode === "build") {
  run(process.execPath, "node_modules/typescript/bin/tsc", "--noEmit");
  run(process.execPath, "node_modules/vite/bin/vite.js", "build");
  process.exit(0);
}
const rpc = "http://127.0.0.1:8545";
const transport = http(rpc, { retryCount: 0 });
const client = createPublicClient({ chain, transport });
if (await client.getChainId().catch(() => 0))
  throw Error("Порт 8545 уже занят");
const node = spawn(
  bin("anvil"),
  [
    "--silent",
    "--host",
    "127.0.0.1",
    "--allow-origin",
    "http://127.0.0.1:5173",
  ],
  { stdio: "inherit" },
);
process.on("exit", () => node.kill());
process.on("SIGINT", () => process.exit());
process.on("SIGTERM", () => process.exit());
for (let i = 0; i < 60; i++) {
  if (node.exitCode !== null) throw Error("Anvil остановлен");
  if ((await client.getChainId().catch(() => 0)) === 31337) break;
  await delay(150);
}
const wallet = createWalletClient({ chain, transport });
const accounts = await wallet.getAddresses();
const account = accounts[0];
const mine = async (hash) => {
  const receipt = await client.waitForTransactionReceipt({
    hash,
    pollingInterval: 100,
  });
  if (receipt.status !== "success") throw Error("Transaction reverted");
  return receipt;
};
const { contractAddress: address } = await mine(
  await wallet.deployContract({
    abi: factory,
    account,
    bytecode: bytecode.object,
  }),
);
const receipt = await mine(
  await wallet.writeContract({
    address,
    account,
    abi: factory,
    functionName: "create",
    args: [accounts.slice(0, 3), 2n, parseEther("1")],
  }),
);
const treasury = parseEventLogs({ abi: factory, logs: receipt.logs })[0].args
  .treasury;
await mine(
  await wallet.sendTransaction({
    account,
    to: treasury,
    value: parseEther("1"),
  }),
);
await mine(
  await wallet.writeContract({
    address: treasury,
    account,
    abi,
    functionName: "propose",
    args: [
      0,
      accounts[4],
      zeroAddress,
      parseEther("0.2"),
      BigInt(Math.floor(Date.now() / 1000) + 86400),
      "Дизайн афиши",
    ],
  }),
);
console.log("Казна", treasury);
mkdirSync("public", { recursive: true });
writeFileSync(
  "public/network.json",
  JSON.stringify({ address, accounts: accounts.slice(0, 5) }),
);
const { createServer } = await import("vite");
const server = await createServer({
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
});
await server.listen();
server.printUrls();
