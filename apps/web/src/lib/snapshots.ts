type Values = Record<string, unknown>;
export type Snapshot = { date: string; values: Values };
const prefix = "lifeos.";
const historyKey = prefix + "preference-history";
import {trackedPreference as tracked,validPreference as valid} from "@lifeos/shared"
export {tracked}
export function current(): Snapshot {
  const values: Values = {};
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix) || !tracked(key.slice(prefix.length))) continue;
    values[key.slice(prefix.length)] = JSON.parse(localStorage.getItem(key)!);
  }
  return { date: new Date().toISOString(), values };
}
export function parseSnapshot(raw: string): Snapshot {
  const s = JSON.parse(raw);
  if (
    s?.format !== "LifeOS-preferences/1" ||
    !s.values ||
    typeof s.values !== "object" ||
    Array.isArray(s.values) ||
    !Object.entries(s.values).every(([k, v]) => valid(k, v)) ||
    !Number.isFinite(Date.parse(s.date))
  )
    throw Error("配置格式不正确，未导入");
  return { date: s.date, values: s.values };
}
export function historyList(): Snapshot[] {
  return JSON.parse(localStorage.getItem(historyKey) ?? "[]");
}
export function checkpoint() {
  const s = current();
  localStorage.setItem(historyKey, JSON.stringify([s, ...historyList()].slice(0, 12)));
  return s;
}
function apply(values: Values) {
  for (const k of Object.keys(current().values)) if (!(k in values)) localStorage.removeItem(prefix + k);
  for (const [k, v] of Object.entries(values)) localStorage.setItem(prefix + k, JSON.stringify(v));
}
export function restore(s: Snapshot) {
  const checked = parseSnapshot(JSON.stringify({ ...s, format: "LifeOS-preferences/1" }));
  const before = checkpoint();
  try {
    apply(checked.values);
  } catch (e) {
    apply(before.values);
    throw e;
  }
}
export function download(name: string, content: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
