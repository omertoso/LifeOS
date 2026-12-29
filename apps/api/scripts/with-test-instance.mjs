/**
 * 在"一次性实例"上跑测试脚本。
 *
 * 测试会写数据、改设置（备份目录、本周复盘、某天的健康记录），可靠性测试还会
 * kill -9 API 进程 —— 这些都不能落在日常开发实例（8100）和它的真实数据库上。
 *
 * 这个 runner 做四件事：
 *   1. 在临时目录建立空库，显式指定 LIFEOS_TEST_DB 时才复制测试夹具
 *   2. 用副本在 8199 起一个 API（被杀掉会自动拉起，供中断测试用）
 *   3. 依次跑指定的脚本，把副本实例的地址传给它们
 *   4. 关掉实例、删除副本
 *
 *   node scripts/with-test-instance.mjs test-functional.mjs [more scripts…]
 *
 * 环境变量：
 *   LIFEOS_TEST_DB   可选，只能指定测试夹具
 *   LIFEOS_TEST_PORT 实例端口（默认 8199）
 *
 * 需要先有构建产物：保持 `pnpm dev` 在跑，或先执行一次 `pnpm build`。
 */
import { execFileSync, spawn } from "node:child_process";
import { writeFileSync, copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const apiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scripts = process.argv.slice(2);
if (!scripts.length) {
  console.error("用法：node scripts/with-test-instance.mjs <script.mjs> [more scripts…]");
  process.exit(2);
}
const accessTest = scripts.includes("test-access.mjs");
if (accessTest && scripts.length !== 1) throw Error("身份校验测试需独立运行");
const entry = resolve(apiRoot, "dist/main.js");
if (!existsSync(entry)) {
  console.error("找不到 dist/main.js：请先 pnpm build，或保持 pnpm dev 在跑。");
  process.exit(2);
}

const port = Number(process.env.LIFEOS_TEST_PORT ?? 8199);
const base = `http://localhost:${port}/api`;
const srcDb = process.env.LIFEOS_TEST_DB ? resolve(apiRoot, process.env.LIFEOS_TEST_DB) : undefined;
const keyboard = scripts.some(name => ["test-guide.mjs","test-final.mjs","test-studio.mjs","test-workflow.mjs","test-navigation.mjs","test-outcome.mjs","test-data-safety.mjs","test-planning.mjs","test-export.mjs","test-review.mjs","test-wiki.mjs","test-areas.mjs","test-desk.mjs","test-ui-forms.mjs","test-ui-theme.mjs","test-ui-perf.mjs","test-ui-grid.mjs","test-keyboard.mjs","test-project-flow.mjs","test-aux-flow.mjs","test-writing-flow.mjs","test-renewals.mjs","test-record-history.mjs","test-rss-workflow.mjs","test-cold-load.mjs"].includes(name));
const empty = !srcDb || process.env.LIFEOS_TEST_EMPTY === "1" || keyboard || scripts.includes("test-restore-safe.mjs") || scripts.includes("test-daily.mjs") || scripts.includes("test-workbench.mjs");
if (!empty && !existsSync(srcDb)) {
  console.error(`找不到数据库：${srcDb}`);
  process.exit(2);
}

// 拒绝复用已占用的端口，避免将常驻服务当成测试实例。
await new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once("error", reject);
  probe.listen(port, "127.0.0.1", () => probe.close(resolve));
});
const workDir = resolve(tmpdir(), `lifeos-test-${process.pid}`);
mkdirSync(workDir, { recursive: true });
const dbCopy = resolve(workDir, "test.db");
if (empty) writeFileSync(dbCopy, "", {flag:"wx"});
else copyFileSync(srcDb, dbCopy);
// 副本跟上代码里的迁移。不改日常库。
execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
  cwd: apiRoot,
  env: { ...process.env, DATABASE_URL: `file:${dbCopy}` },
  stdio: "inherit",
});

let child = null;
let stopping = false;

function start() {
  if (stopping) return;
  const { LIFEOS_ACCESS_USER: _user, LIFEOS_ACCESS_PASSWORD: _password, ...baseEnv } = process.env;
  child = spawn(process.execPath, ["--require", resolve(apiRoot, "scripts/mock-external.cjs"), entry], {
    cwd: apiRoot,
    env: { ...baseEnv, DATABASE_URL: `file:${dbCopy}`, PORT: String(port), HOST: "127.0.0.1",
      ...(accessTest ? { LIFEOS_ACCESS_USER: "local-test", LIFEOS_ACCESS_PASSWORD: "fixture-credential" } : {}),
      LIFEOS_SERVE_WEB: keyboard || scripts.includes("test-workbench.mjs") ? "1" : "0" },
    stdio: process.env.LIFEOS_TEST_SERVER_LOG === "1" ? "inherit" : "ignore",
  });
  // 可靠性测试会 kill -9 它；没在收尾就自动拉起
  child.on("exit", () => {
    if (stopping) return;
    setTimeout(start, 300);
  });
}

async function waitUp(timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const target = accessTest ? new URL("/healthz", base) : `${base}/overview/today`;
      const r = await fetch(target, { headers: { connection: "close" } });
      if (r.ok) return;
    } catch {
      /* 还没起来 */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`实例没能在 ${timeoutMs}ms 内就绪（${base}）`);
}

function run(script) {
  return new Promise((res) => {
    const args = [resolve(apiRoot, "scripts", script), base];
    if (script === "test-recurrences.mjs") args.push(dbCopy);
    const p = spawn(process.execPath, args, { cwd: apiRoot, stdio: "inherit" });
    p.on("exit", (code) => res(code ?? 1));
  });
}

start();
const codes = [];
try {
  await waitUp();
  console.log(`一次性实例已就绪：${base}\n数据库副本：${dbCopy}\n`);
  for (const s of scripts) codes.push(await run(s));
} finally {
  stopping = true;
  child?.kill();
  // 给实例一点时间释放文件句柄再删副本
  await new Promise((r) => setTimeout(r, 400));
  rmSync(workDir, { recursive: true, force: true });
}

console.log("\n" + "─".repeat(50));
codes.forEach((c, i) => console.log(`${scripts[i]}：${c === 0 ? "通过" : `退出码 ${c}`}`));
process.exit(codes.every((c) => c === 0) ? 0 : 1);
