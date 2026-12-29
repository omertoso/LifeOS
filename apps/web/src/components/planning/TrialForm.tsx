import { useState } from "react";
import dayjs from "dayjs";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { saveShortcut, useWritingDraft } from "../../hooks/useWritingDraft";
import { Button } from "../ui";
import { TextInput, Textarea } from "../ui/fields";
import { invalidateTaskQueries } from "../project/useTaskMutations";

const fields = {
  hypothesis: "我的判断",
  change: "只改变一个做法",
  expectation: "用什么结果判断有改善？",
  stop: "满足什么条件就停止？",
};
type Draft = Record<keyof typeof fields, string> & { day: string; version: string };
type Props = { question: number; period: string; version: string; disabled: boolean };
export function TrialForm({ question, period, version, disabled }: Props) {
  const key = period + "." + question;
  const store = useWritingDraft<Draft>("learning-trial");
  const [draft, setDraft] = useState(() => store.read(key));
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const value = draft ?? { version, hypothesis: "", change: "", expectation: "", day: "", stop: "" };
  function edit(patch: Partial<Draft>) {
    const next = { ...value, ...patch };
    setDraft(next);
    store.write(key, next);
  }
  const save = useMutation({
    mutationFn: (entry: Draft) =>
      api.post<{ id: number }>("/reports/learning/trial", { ...entry, question, period }),
    onSuccess: async () => {
      setDraft(undefined);
      store.write(key);
      setOpen(false);
      toast.success("试验已记录，验证待办已加入日历");
      await Promise.all([
        invalidateTaskQueries(qc),
        ...["reports", "notes", "note-tags", "search", "entity-links"].map((k) =>
          qc.invalidateQueries({ queryKey: [k] }),
        ),
      ]);
    },
    onError: (e: Error) => {
      toast.error(e.message);
      void qc.invalidateQueries({ queryKey: ["reports", "learning", period] });
    },
  });
  const stale = value.version !== version;
  const minimum = dayjs().add(1, "day").format("YYYY-MM-DD");
  const keys = Object.keys(fields) as (keyof typeof fields)[];
  const blocked = disabled || save.isPending || stale || value.day < minimum || keys.some((k) => !value[k].trim());
  function submit() {
    if (!blocked) save.mutate(value);
  }
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="plan-fold">
      <summary>设计改进试验{draft ? " · 草稿" : ""}</summary>
      {open && (
        <fieldset
          className="desk-stack plan-form min-w-0"
          disabled={save.isPending}
          onKeyDown={(e) => saveShortcut(e, submit)}
        >
          {keys.map((k) => (
            <label key={k}>
              {fields[k]}
              <Textarea
                rows={2}
                maxLength={500}
                value={value[k]}
                onChange={(e) => edit({ [k]: e.target.value })}
              />
            </label>
          ))}
          <label>
            验证日期
            <TextInput
              type="date"
              min={minimum}
              value={value.day}
              onChange={(e) => edit({ day: e.target.value })}
            />
          </label>
          <small>保存当前两周的证据摘要并创建一条验证待办，原来的计划保持不变。</small>
          {stale && (
            <div role="alert">
              记录已变化，请核对上方证据和已有试验。
              <Button size="sm" disabled={disabled} onClick={() => edit({ version })}>
                已核对，使用最新记录
              </Button>
            </div>
          )}
          <div className="desk-tools">
            <Button size="sm" disabled={blocked} onClick={submit}>
              保存试验并安排验证
            </Button>
            {store.status(key, () => setDraft(undefined))}
          </div>
        </fieldset>
      )}
    </details>
  );
}
