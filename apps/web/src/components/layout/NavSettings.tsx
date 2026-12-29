import { useEffect, useState } from "react";
import { NAV_MODULES } from "./nav-config";
import { Button } from "../ui";
import { WorkspaceDialog } from "../ui/overlays";
import { readLocal, writeLocal } from "../workbench/context";
const defaults = NAV_MODULES.map((m) => m.id);
type Settings = { order: string[]; hidden: string[] };
const initial: Settings = { order: defaults, hidden: [] };
export function useNavSettings() {
  const [prefs, save] = useState(() => readLocal("navigation.v1", initial));
  useEffect(() => {
    const refresh = () => save(readLocal("navigation.v1", initial));
    window.addEventListener("lifeos:navigation", refresh);
    return () => window.removeEventListener("lifeos:navigation", refresh);
  }, []);
  const [open, set] = useState(false);
  const [draft, edit] = useState(prefs);
  const ordered = (input: Settings) =>
    Array.from(new Set([...input.order, ...defaults])).flatMap((id) => NAV_MODULES.filter((m) => m.id === id));
  const modules = ordered(prefs)
    .map((m) => ({ ...m, items: m.items.filter((i) => !prefs.hidden.includes(i.key)) }))
    .filter((m) => m.items.length);
  function move(i: number, d: number) {
    const order = ordered(draft).map((m) => m.id);
    const [key] = order.splice(i, 1);
    order.splice(i + d, 0, key!);
    edit({ ...draft, order });
  }
  const control = (
    <>
      <button
        style={{ marginLeft: "auto" }}
        onClick={() => {
          edit(prefs);
          set(true);
        }}
      >
        自定义导航
      </button>
      <WorkspaceDialog
        open={open}
        title="自定义导航"
        onCancel={() => set(false)}
        onOk={() => {
          save(draft);
          writeLocal("navigation.v1", draft);
          window.dispatchEvent(new Event("lifeos:navigation"));
          set(false);
        }}
        okText="应用"
      >
        <div className="desk-stack">
          <small>仅影响本机侧栏，隐藏的页面可从命令面板打开。</small>
          {ordered(draft).map((m, i) => (
            <div
              key={m.id}
              draggable
              onDragStart={(e) => e.dataTransfer.setData("application/x-life-module", m.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const from = ordered(draft).findIndex(
                  (group) => group.id === e.dataTransfer.getData("application/x-life-module"),
                );
                if (from >= 0) move(from, i - from);
              }}
            >
              <div className="desk-tools">
                <b className="cursor-grab" title="拖动排序">
                  ⠿ {m.label}
                </b>
                <button
                  type="button"
                  aria-label={"切换整组" + m.label}
                  onClick={() => {
                    const keys = m.items.map((it) => it.key);
                    const hide = keys.some((key) => !draft.hidden.includes(key));
                    const other = draft.hidden.filter((key) => !keys.includes(key));
                    edit({ ...draft, hidden: hide ? [...other, ...keys] : other });
                  }}
                >
                  {m.items.every((it) => draft.hidden.includes(it.key)) ? "显示整组" : "隐藏整组"}
                </button>
                <Button size="sm" ariaLabel={"上移" + m.label} disabled={!i} onClick={() => move(i, -1)}>
                  ↑
                </Button>
                <Button
                  size="sm"
                  ariaLabel={"下移" + m.label}
                  disabled={i === defaults.length - 1}
                  onClick={() => move(i, 1)}
                >
                  ↓
                </Button>
              </div>
              <div className="desk-tools">
                {m.items.map((it) => (
                  <label key={it.key}>
                    <input
                      type="checkbox"
                      checked={!draft.hidden.includes(it.key)}
                      onChange={(e) =>
                        edit({
                          ...draft,
                          hidden: e.target.checked
                            ? draft.hidden.filter((k) => k !== it.key)
                            : [...draft.hidden, it.key],
                        })
                      }
                    />{" "}
                    {it.label}
                  </label>
                ))}
              </div>
            </div>
          ))}
          <Button onClick={() => edit(initial)}>恢复默认</Button>
        </div>
      </WorkspaceDialog>
    </>
  );
  return { modules, control };
}
