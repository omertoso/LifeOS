import { useState } from "react";
import { toast } from "sonner";
import { useWritingDraft } from "../../hooks/useWritingDraft";
import { Button } from "../ui";
import { TextInput } from "../ui/fields";

type Draft = { kind: string; direction: string; reason: string; source: string };
const blank: Draft = { kind: "", direction: "", reason: "", source: "" };
const kinds = ["延续", "停止投入", "尝试"];
type Props = {
  year: string;
  text: string;
  write: (value: string) => void;
  disabled: boolean;
  plan: (line: string) => void;
};
export function AnnualDirection({ year, text, write, disabled, plan }: Props) {
  const store = useWritingDraft<Draft>("annual-direction");
  const [value, setValue] = useState(() => store.read(year) ?? blank);
  const next = Number(year) + 1;
  const prefix = "【" + next + " · ";
  const lines = text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
  const directions = [...new Set(lines.filter((s) => kinds.some((k) => s.startsWith(prefix + k + "】"))))];
  const sources = [...new Set(lines.filter((s) => !s.startsWith(prefix) && s.length <= 1000))];
  function edit(patch: Partial<Draft>) {
    const updated = { ...value, ...patch };
    setValue(updated);
    store.write(year, updated);
  }
  const stale = !!value.source && !sources.includes(value.source);
  const line =
    prefix +
    value.kind +
    "】" +
    value.direction.trim() +
    " ｜ 依据：" +
    value.reason.trim() +
    (value.source ? " ｜ 引用：" + value.source : "");
  const blocked = disabled || stale || !value.kind || !value.direction.trim() || !value.reason.trim();
  function add() {
    if (blocked) return;
    const body = text + (text && !text.endsWith("\n") ? "\n" : "") + line;
    if (body.length > 20000) {
      toast.error("复盘已接近字数上限，请缩短文字");
      return;
    }
    if (directions.includes(line)) {
      toast.info("这条方向已在草稿中");
      return;
    }
    write(body);
    setValue(blank);
    store.write(year);
    toast.success("已加入年度复盘草稿，请保存复盘");
  }
  return (
    <details className="plan-fold w-full">
      <summary>
        {next} 年的选择 · {directions.length} 项{store.read(year) ? " · 草稿" : ""}
      </summary>
      <div className="desk-stack min-w-0">
        {directions.map((d) => (
          <div className="grid gap-1 break-all py-1" key={d}>
            <span>{d}</span>
            <div>
              <Button
                size="sm"
                disabled={disabled || d.length > 1900 || next < new Date().getFullYear()}
                onClick={() => plan(d)}
              >
                安排第一步
              </Button>
            </div>
          </div>
        ))}
        <fieldset className="desk-stack plan-form min-w-0" disabled={disabled}>
          <div className="desk-tools">
            {kinds.map((k) => (
              <Button
                key={k}
                size="sm"
                aria-pressed={value.kind === k}
                variant={value.kind === k ? "primary" : undefined}
                onClick={() => edit({ kind: k })}
              >
                {k}
              </Button>
            ))}
          </div>
          <TextInput
            aria-label="来年方向"
            placeholder="明年想延续、放下或尝试什么？"
            maxLength={160}
            value={value.direction}
            onChange={(e) => edit({ direction: e.target.value })}
          />
          <TextInput
            aria-label="来年选择的依据"
            placeholder="哪些结果或代价让你这样决定？"
            maxLength={400}
            value={value.reason}
            onChange={(e) => edit({ reason: e.target.value })}
          />
          <select
            className="w-full min-w-0"
            aria-label="引用年度复盘中的一条证据"
            value={value.source}
            onChange={(e) => edit({ source: e.target.value })}
          >
            <option value="">可选 · 引用年度复盘中的一行（最多 1000 字）</option>
            {stale && (
              <option disabled value={value.source}>
                原引用已变化，请重新选择
              </option>
            )}
            {sources.map((s) => (
              <option key={s} value={s}>
                {s.slice(0, 120)}
              </option>
            ))}
          </select>
          {stale && (
            <small role="alert" className="break-all">
              原引用 · {value.source}
            </small>
          )}
          <small>先写入复盘草稿。选择「安排第一步」并确认后才创建待办，不改变现有项目和目标状态。</small>
          <div className="desk-tools">
            <Button size="sm" disabled={blocked} onClick={add}>
              加入年度复盘草稿
            </Button>
            {store.status(year, () => setValue(blank))}
          </div>
        </fieldset>
      </div>
    </details>
  );
}
