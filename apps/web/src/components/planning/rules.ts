import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, ApiError } from "../../lib/api";
import { readLocal, writeLocal } from "../../lib/local";
export type Rule = {
  id: number;
  createdAt: string;
  source: "tasks" | "reading";
  planId?: number;
  since: string;
  expected: number;
};
const key = "okr.rules.v1";
export const rules = () => readLocal<Record<number, Rule>>(key, {});
export function configure(id: number, r?: Rule) {
  const data = rules();
  if (r) data[id] = r;
  else delete data[id];
  writeLocal(key, data);
}
export async function sync(qc: QueryClient, r: Rule) {
  const result = await api.post<{ value: number; changed: boolean }>("/planning/sync", r);
  if (result.changed)
    for (const q of ["goals", "overview", "reports", "entity-links"]) void qc.invalidateQueries({ queryKey: [q] });
  return { ...r, expected: result.value };
}
export function watchProgress(qc: QueryClient) {
  let queue = Promise.resolve();
  function onWrite() {
    queue = queue.then(async () => {
      for (const r of Object.values(rules())) {
        try {
          const next = await sync(qc, r);
          if (JSON.stringify(rules()[r.id]) === JSON.stringify(r) && r.expected !== next.expected)
            configure(r.id, next);
        } catch (e) {
          if (e instanceof ApiError && [400, 404, 409].includes(e.status)) {
            if (JSON.stringify(rules()[r.id]) === JSON.stringify(r)) configure(r.id);
            toast.warning(e.message + " · 请重新设置自动推进");
          } else toast.error("自动推进未同步，请检查网络");
        }
      }
    });
  }
  window.addEventListener("lifeos:progress", onWrite);
  return () => window.removeEventListener("lifeos:progress", onWrite);
}
