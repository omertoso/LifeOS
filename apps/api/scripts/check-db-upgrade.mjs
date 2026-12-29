import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";

const prisma = fileURLToPath(new URL("../prisma/", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "lifeos-upgrade-"));
const migrations = join(root, "migrations");
const schema = join(root, "schema.prisma");
const database = "file:" + join(root, "upgrade.db");
const cutoff = "20261228010000_rss_collections_and_context";
const client = new PrismaClient({ datasourceUrl: database });
const runPrisma = (...args) => execFileSync("pnpm", ["exec", "prisma", ...args], {
  env: { ...process.env, DATABASE_URL: database },
  stdio: "inherit",
});
const deploy = () => runPrisma("migrate", "deploy", "--schema", schema);
const migrationNames = readdirSync(join(prisma, "migrations"), { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
function copyMigrations(names) {
  for (const name of names) cpSync(join(prisma, "migrations", name), join(migrations, name), { recursive: true });
}

try {
  mkdirSync(migrations);
  cpSync(join(prisma, "schema.prisma"), schema);
  cpSync(join(prisma, "migrations", "migration_lock.toml"), join(migrations, "migration_lock.toml"));
  writeFileSync(join(root, "upgrade.db"), "", { flag: "wx" });
  copyMigrations(migrationNames.filter(name => name <= cutoff));
  deploy();

  await client.$executeRaw`
    INSERT INTO ReadingPlan (id, label, url, mode, readerMode, updatedAt)
    VALUES (5, '旧订阅', 'https://fixture.invalid/feed', 'all', 'plain', CURRENT_TIMESTAMP),
           (20, '已删订阅', 'https://fixture.invalid/removed', 'daily', 'study', CURRENT_TIMESTAMP)
  `;
  await client.$executeRaw`DELETE FROM ReadingPlan WHERE id = 20`;
  await client.$executeRaw`INSERT INTO ReadingArticle (id, sourceKey, title, source, body) VALUES (9, 'fixture', '旧文章', '夹具', '旧正文')`;
  await client.$executeRaw`INSERT INTO ReadingReceipt (id, planId, articleId) VALUES (3, 5, 9)`;
  await client.$executeRaw`INSERT INTO Goal (id, title, targetValue, progressValue) VALUES (7, '旧目标', 12, 7)`;
  await client.$executeRaw`INSERT INTO GoalProgress (id, goalId, delta, valueAfter) VALUES (11, 7, 7, 7)`;
  await client.$executeRaw`INSERT INTO Project (id, name) VALUES (2, '旧项目')`;
  await client.$executeRaw`
    INSERT INTO Task (id, title, projectId, updatedAt)
    VALUES (1, '甲', 2, CURRENT_TIMESTAMP), (2, '乙', 2, CURRENT_TIMESTAMP), (3, '丙', 2, CURRENT_TIMESTAMP)
  `;
  await client.$executeRaw`INSERT INTO TaskDependency (beforeId, afterId) VALUES (1, 2)`;
  await client.$executeRaw`
    INSERT INTO EntityLink (sourceType, sourceId, targetType, targetId, relation)
    VALUES ('task', 1, 'task', 2, 'blocks'), ('task', 2, 'task', 3, 'blocks'), ('task', 2, 'task', 1, 'blocks')
  `;
  await client.$executeRaw`
    INSERT INTO TaskRecurrence (id, title, anchorDay, nextDay, updatedAt) VALUES (5, '旧重复任务', 1, '2026-12-01', CURRENT_TIMESTAMP)
  `;
  await client.$disconnect();

  copyMigrations(migrationNames.filter(name => name > cutoff));
  deploy();
  runPrisma("migrate", "diff", "--from-url", database, "--to-schema-datamodel", schema, "--exit-code");
  assert.deepEqual(await client.$queryRaw`PRAGMA foreign_key_check`, []);
  assert.deepEqual(await client.$queryRaw`PRAGMA integrity_check`, [{ integrity_check: "ok" }]);

  const subscription = await client.readingPlan.findUniqueOrThrow({ where: { id: 5 }, include: { receipts: true } });
  assert.equal(subscription.label, "旧订阅");
  assert.equal(subscription.readerMode, "plain");
  assert.equal(subscription.receipts[0].articleId, 9);
  assert.equal((await client.readingPlan.create({ data: { url: "https://fixture.invalid/new" } })).id, 21);
  const goal = await client.goal.findUniqueOrThrow({ where: { id: 7 }, include: { progressHistory: true } });
  assert.deepEqual([goal.targetValue, goal.progressValue, goal.baseline, goal.precision], [12, 7, null, 0]);
  assert.equal(goal.progressHistory[0].id, 11);
  assert.equal(goal.progressHistory[0].valueAfter, 7);
  assert.equal((await client.taskRecurrence.findUniqueOrThrow({ where: { id: 5 } })).catchUp, "all");
  const edges = await client.taskDependency.findMany({ orderBy: { beforeId: "asc" } });
  assert.deepEqual(edges, [{ beforeId: 1, afterId: 2 }, { beforeId: 2, afterId: 3 }]);
  assert.equal(await client.entityLink.count({ where: { relation: { startsWith: "legacy_blocks:" } } }), 1);
  console.log("旧库迁移、Schema 一致性、SQLite 完整性、订阅回执、自增序列、目标流水及任务关联通过");
} finally {
  await client.$disconnect();
  rmSync(root, { recursive: true, force: true });
}
