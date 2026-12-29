import { useSyncExternalStore } from "react";
import { toast } from "sonner";

export type Snapshot = {
  monday: string;
  project: number;
  revision: string;
  previous: number | null;
  minutes: number;
  missing: number;
  available: number | null;
};
export type Draft = Snapshot & { name?: string; choice: string; reason: string };

const prefix = "lifeos.draft.week-decision.";
const listeners = new Set<() => void>();
let drafts: Map<string, Draft> | undefined;
let warned = false;
function warn() {
  if (!warned) toast.warning("无法访问标签页存储，请在刷新前复制取舍草稿");
  warned = true;
}
function snapshot() {
  if (drafts) return drafts;
  drafts = new Map();
  try {
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      try {
        const draft = JSON.parse(sessionStorage.getItem(key) ?? "null");
        if (
          draft &&
          typeof draft.reason === "string" &&
          typeof draft.choice === "string" &&
          typeof draft.monday === "string" &&
          Number.isSafeInteger(draft.project) &&
          key === prefix + draft.monday + "." + draft.project
        )
          drafts.set(key.slice(prefix.length), draft);
      } catch {
        /* Leave unrecognized records untouched. */
      }
    }
  } catch {
    queueMicrotask(warn);
  }
  return drafts;
}
function subscribe(callback: () => void) {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
}
export const useDecisions = () => useSyncExternalStore(subscribe, snapshot);

export const useDecisionDraft = (key: string) => useSyncExternalStore(subscribe, () => snapshot().get(key));

export function storeDecision(key: string, value?: Draft) {
  const next = new Map(snapshot());
  if (value) next.set(key, value);
  else next.delete(key);
  try {
    if (value) sessionStorage.setItem(prefix + key, JSON.stringify(value));
    else sessionStorage.removeItem(prefix + key);
  } catch {
    warn();
  }
  drafts = next;
  listeners.forEach((notify) => notify());
}
