import { spawn, execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  parseEther,
  parseEventLogs,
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
const {
  abi: factory,
  bytecode,
  deployedBytecode,
} = artifact("TreasuryFactory");
mkdirSync("src", { recursive: true });
writeFileSync(
  "src/abi.ts",
  "export const abi=" +
    JSON.stringify(abi) +
    " as const; export const factory=" +
    JSON.stringify(factory) +
    " as const; export const creationCode=" +
    JSON.stringify(bytecode.object) +
    " as const; export const runtimeHash=" +
    JSON.stringify(keccak256(deployedBytecode.object)) +
    " as const;",
);
if (mode === "build" || mode === "sepolia") {
  run(process.execPath, "node_modules/typescript/bin/tsc", "--noEmit");
  const { build } = await import("vite");
  await build({
    mode: mode === "sepolia" ? "sepolia" : "production",
    base: "./",
    publicDir: mode === "sepolia" ? false : "public",
    build: {
      target: "es2022",
      outDir: mode === "sepolia" ? "dist/sepolia" : "dist",
    },
  });
  process.exit(0);
}
const dashboard = mode === "dashboard";
const preview = mode === "preview" || dashboard;
const port = dashboard ? 5178 : preview ? 5174 : 5173;
const rpcPort = dashboard ? 8550 : preview ? 8546 : 8545;
const now = Math.floor(Date.now() / 1000);
const rpc = "http://127.0.0.1:" + rpcPort;
const transport = http(rpc, { retryCount: 0 });
const client = createPublicClient({ chain, transport });
if (await client.getChainId().catch(() => 0))
  throw Error("Порт занят " + rpcPort);
const node = spawn(
  bin("anvil"),
  [
    "--silent",
    "--timestamp",
    String(now - 30 * 86400),
    "--port",
    String(rpcPort),
    "--host",
    "127.0.0.1",
    "--allow-origin",
    "http://127.0.0.1:" + port,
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
async function create(size, threshold, limit) {
  const receipt = await mine(
    await wallet.writeContract({
      address,
      account,
      abi: factory,
      functionName: "create",
      args: [accounts.slice(0, size), BigInt(threshold), parseEther(limit)],
    }),
  );
  return parseEventLogs({ abi: factory, logs: receipt.logs })[0].args.treasury;
}
const treasury = await create(3, 2, "1");
const ctx = { client, wallet, mine, accounts, treasury, abi, now };
const { seedProjects } = await import("./seed-projects.mjs");
const seedConcert = dashboard
  ? (await import("./seed-week.mjs")).concert(ctx)
  : undefined;
const names = await seedProjects({ ...ctx, create, seedConcert });
if (!dashboard) {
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
      functionName: "proposePayment",
      args: [
        accounts[4],
        parseEther("0.2"),
        BigInt(Math.floor(Date.now() / 1000) + 86400),
        "Дизайн афиши",
        1,
      ],
    }),
  );
}
console.log("Казна", treasury);
const network = JSON.stringify({
  address,
  accounts: accounts.slice(0, 5),
  names: [dashboard ? "Концерт" : "Афиша", ...names],
  teamChanges: true,
  categories: true,
});
const { createServer } = await import("vite");
const server = await createServer({
  cacheDir: preview ? ".tools/" + mode + "-cache" : undefined,
  define: {
    "import.meta.env.VITE_PREVIEW": JSON.stringify(preview),
    "import.meta.env.VITE_DASHBOARD": JSON.stringify(dashboard),
  },
  plugins: [
    {
      name: "local-network",
      configureServer(server) {
        server.middlewares.use("/network.json", (_req, res) => {
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          res.end(network);
        });
      },
    },
  ],
  server: { host: "127.0.0.1", port, strictPort: true },
});
await server.listen();
server.printUrls();
