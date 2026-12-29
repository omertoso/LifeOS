import assert from "node:assert/strict";
import { accessPolicy } from "../dist/common/access.js";

const base = process.argv[2];
assert.match(base, /^http:\/\/localhost:\d+\/api$/);
assert.notEqual(new URL(base).port, "8100");
assert.equal(accessPolicy({}).host, "127.0.0.1");
assert.throws(() => accessPolicy({ HOST: "0.0.0.0" }));
assert.throws(() => accessPolicy({ HOST: "0.0.0.0", LIFEOS_ACCESS_USER: "local-test" }));
assert.equal(accessPolicy({
  HOST: "0.0.0.0", LIFEOS_ACCESS_USER: "local-test", LIFEOS_ACCESS_PASSWORD: "fixture-credential",
}).host, "0.0.0.0");

const auth = credentials => "Basic " + Buffer.from(credentials).toString("base64");
const authorized = auth("local-test:fixture-credential");
const endpoint = base + "/backup/export";
const denied = await fetch(endpoint);
assert.equal(denied.status, 401);
assert.match(denied.headers.get("www-authenticate"), /^Basic /);
assert.equal((await fetch(endpoint, { headers: { authorization: auth("local-test:wrong") } })).status, 401);
assert.equal((await fetch(base + "/calendar-events/subscription.ics")).status, 401);

const title = "隔离库身份验证";
const write = headers => fetch(base + "/tasks", {
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify({ title }),
});
assert.equal((await write()).status, 401);
assert.equal((await write({ authorization: authorized, origin: "https://other.invalid" })).status, 403);
assert.equal((await write({ authorization: authorized })).status, 201);
const exported = await fetch(endpoint, { headers: { authorization: authorized } });
assert.equal(exported.status, 200);
assert.deepEqual((await exported.json()).data.tasks.map(task => task.title), [title]);
assert.equal((await fetch(base + "/calendar-events/subscription.ics", { headers: { authorization: authorized } })).status, 200);
console.log("回环默认值、联网配置、未授权禁止导出写入和授权操作通过");
