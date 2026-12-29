import { Combobox } from "@/components/ui/combobox";
import { usePersistedState } from "./project/useTaskMutations";

const options = [
  { value: "default", label: "默认排序" },
  { value: "dueAsc", label: "截止日期 · 从近到远" },
  { value: "dueDesc", label: "截止日期 · 从远到近" },
  { value: "updatedDesc", label: "更新时间 · 最新在前" },
  { value: "updatedAsc", label: "更新时间 · 最早在前" },
  { value: "createdDesc", label: "创建时间 · 最新在前" },
  { value: "createdAsc", label: "创建时间 · 最早在前" },
] as const;

export type DateOrder = (typeof options)[number]["value"];

export function useDateSort(view: string) {
  const [order, setOrder] = usePersistedState<DateOrder>("lifeos.sort." + view, "default");
  const choices = options.filter(item => {
    if (item.value.startsWith("updated")) return view === "Notes" || view === "Tasks";
    if (item.value.startsWith("due")) return view !== "Notes";
    return true;
  });
  const control = <Combobox aria-label="排序方式" style={{ width: 184 }} value={order} onChange={setOrder} options={choices} />;
  return { order, setOrder, control };
}

// 日期来自 API 的 YYYY-MM-DD 和 UTC ISO 时间。同日按创建时间打破平局，无期限始终排末尾。
export function byDate<T extends { id: number; createdAt: string; dueDay?: string | null; deadline?: string | null }>(
  items: T[], order: DateOrder,
): T[] {
  if (order === "default") return items;
  return [...items].sort((a, b) => {
    if (order === "dueAsc" || order === "dueDesc") {
      const x = a.dueDay ?? a.deadline;
      const y = b.dueDay ?? b.deadline;
      if (!!x !== !!y) return x ? -1 : 1;
      if (x && y && x !== y) return (x < y ? -1 : 1) * (order === "dueAsc" ? 1 : -1);
    }
    return (a.createdAt.localeCompare(b.createdAt) || a.id - b.id) * (order === "createdAsc" ? 1 : -1);
  });
}
