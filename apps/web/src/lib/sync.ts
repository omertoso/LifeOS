import { toast } from "sonner";
import { api } from "./api";
import { current, parseSnapshot, restore, type Snapshot } from "./snapshots";

type Packet = { version: string; values: Snapshot["values"] };
const key = "lifeos.preferences.sync";
const url = "/planning/preferences";
const same = (a: Packet["values"], b: Packet["values"]) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.keys(a).every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
export function enabled() {
  try {
    return !!localStorage.getItem(key);
  } catch {
    return false;
  }
}
function packet(p: Packet) {
  const { values } = parseSnapshot(
    JSON.stringify({ format: "LifeOS-preferences/1", date: new Date().toISOString(), values: p.values }),
  );
  return { version: p.version, values };
}
export const remote = async () => packet(await api.get<Packet>(url));
let busy = false;
let status = "";
export const syncStatus = () => status;
function report(s: string) {
  status = s;
  window.dispatchEvent(new Event("preferences:status"));
}
export function disable() {
  localStorage.removeItem(key);
  report("");
}
export async function sync(mode: "auto" | "pull" | "push" = "auto", version?: string) {
  if (busy) {
    if (mode !== "auto") throw Error("正在同步，请稍后再试");
    return;
  }
  busy = true;
  try {
    const initial = localStorage.getItem(key);
    if (!initial && mode === "auto") return;
    const base = initial ? packet(JSON.parse(initial)) : undefined;
    const before = packet({ version: "", values: current().values });
    let server = await remote();
    if (initial !== localStorage.getItem(key) || !same(before.values, current().values))
      throw Error("本地刚发生变化，稍后重试");
    if (mode !== "auto" && server.version !== version) throw Error("服务端版本已变化，请重新核对");
    if (
      mode === "auto" &&
      server.version !== base?.version &&
      !same(before.values, server.values) &&
      (!base || !same(before.values, base.values) || !server.version)
    ) {
      report("两端版本有变化，已暂停覆盖");
      toast.warning("偏好同步冲突，请在配置与恢复中核对", { id: "sync-conflict" });
      return;
    }
    const pull = mode === "pull" || (mode === "auto" && server.version !== base?.version);
    if (!same(before.values, server.values)) {
      if (pull) {
        if (!server.version) throw Error("服务端暂无配置");
        restore({ date: new Date().toISOString(), values: server.values });
        toast("偏好已同步，重新打开页面后全部生效", { id: "sync-reload" });
      } else {
        server = await api.post<Packet>(url, { version: server.version, values: before.values });
        if (initial !== localStorage.getItem(key)) return;
      }
    } else if (!server.version && mode === "push")
      server = await api.post<Packet>(url, { version: "", values: before.values });
    localStorage.setItem(key, JSON.stringify(server));
    report("最近同步 " + new Date().toLocaleTimeString());
  } catch (e) {
    report((e as Error).message);
    if (mode !== "auto") throw e;
  } finally {
    busy = false;
  }
}
let started = false;
export function start() {
  if (started) return;
  started = true;
  let timeout: number;
  const run = () => {
    if (enabled()) void sync();
  };
  window.addEventListener("preferences:changed", () => {
    window.clearTimeout(timeout);
    timeout = window.setTimeout(run, 700);
  });
  window.addEventListener("online", run);
  window.addEventListener("focus", run);
  window.setInterval(() => {
    if (!document.hidden) run();
  }, 60000);
  run();
}
