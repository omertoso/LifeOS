import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { localDay } from "@lifeos/shared";
import { Button, Panel } from "../components/ui";
import { api } from "../lib/api";
import { download } from "../lib/snapshots";
import { readLocal, writeLocal } from "../lib/local";
import { Workspace, type WorkData, type Entry, label, note, useRecord } from "./workData";

const forms = {
  机会: ["预期收益", "投入小时", "放弃什么", "复议日"],
  取舍: ["选择", "理由", "复议日"],
  流程: ["步骤"],
  执行: ["执行心得"],
  作品: ["实际成果", "量化变化", "证据路径"],
  转折: ["发生日", "类型", "发生了什么", "改变了什么"],
  试验: ["基线", "目标值", "单位", "假设", "只改变一件事", "停止条件", "验证日"],
  评估: ["实测值", "结论", "依据"],
  练习: ["通过标准", "应用场景", "复测日"],
  复测: ["表现", "证据", "间隔天数"],
  底线: ["维度", "每日下限分钟"],
  记录: ["实际分钟", "说明"],
  能力: ["当前等级", "期望等级", "证明材料", "下一步"],
};
type Kind = keyof typeof forms;
const choices: Record<string, string[]> = {
  选择: ["观察", "暂缓", "放弃", "重新考虑"],
  类型: ["成就", "失败", "关键决策", "转折"],
  结论: ["保留方法", "更换方法", "寻求帮助", "停止"],
  表现: ["独立完成", "借助帮助", "仍有阻碍"],
  维度: ["睡眠", "运动", "休息", "家庭时间"],
  当前等级: ["入门", "熟悉", "独立", "精通"],
  期望等级: ["入门", "熟悉", "独立", "精通"],
};
const numbers = ["投入小时", "基线", "目标值", "实测值", "间隔天数", "每日下限分钟", "实际分钟"];
const dates = ["复议日", "验证日", "复测日", "发生日"];
const long = ["步骤", "实际成果", "证据", "发生了什么", "执行心得", "依据"];
const optional = ["说明", "执行心得", "复议日", "证据路径"];
const field = (n: Entry, k: string) => label(n, k) ?? "";
function after(today: string, days: number) {
  const day = new Date(today + "T12:00:00");
  day.setDate(day.getDate() + days);
  return localDay(day);
}
type Props = {
  d: WorkData;
  kind: Kind;
  source?: Entry;
  skill?: number;
  skills?: { id: number; title: string }[];
  initial?: Record<string, string>;
  onDone?: () => void;
};
export function Compose({ d, kind, source, skill, skills, initial, onDone }: Props) {
  const key = ["studio.draft", kind, source?.id, skill, initial?.前置].join(".");
  const [v, set] = useState(() => readLocal<Record<string, string>>(key, initial ?? {}));
  const [done, check] = useState<number[]>([]);
  const steps = kind === "执行" && source ? source.body.split("\n").filter((s) => s.trim()) : [];
  const mutation = useRecord(() => {
    writeLocal(key, null);
    set(initial ?? {});
    check([]);
    onDone?.();
  });
  function change(k: string, value: string) {
    if (mutation.isPending) return;
    const next = { ...v, [k]: value };
    set(next);
    writeLocal(key, next);
  }
  function submit() {
    const title = source?.title ?? skills?.find((x) => x.id === skill)?.title ?? v.名称?.trim();
    if (mutation.isPending) return;
    if (!title || forms[kind].some((k) => !optional.includes(k) && !v[k]?.trim()))
      return toast.error("请补齐必填项");
    const labels: string[] = [];
    const lines: string[] = [];
    if (source) labels.push("来源=" + source.id);
    if (skill) labels.push("技能=" + skill);
    if (v.目标) labels.push("目标=" + v.目标);
    if (skill && v.前置) {
      const seen = new Set([skill]);
      let cursor = Number(v.前置);
      while (cursor) {
        if (seen.has(cursor)) return toast.error("前置能力形成循环");
        seen.add(cursor);
        const previous = d.events.find((n) => n.kind === "能力" && Number(label(n, "技能")) === cursor);
        cursor = previous ? Number(label(previous, "前置")) : 0;
      }
    }
    if (v.前置) labels.push("前置=" + v.前置);
    for (const k of forms[kind]) {
      const x = v[k]?.trim();
      if (!x) continue;
      if (numbers.includes(k) || dates.includes(k) || choices[k]) labels.push(k + "=" + x);
      lines.push(k === "步骤" ? x : k + " · " + x);
    }
    if (kind === "复测") labels.push("复测日=" + after(d.today, Number(v.间隔天数)));
    if (kind === "执行") lines.unshift(...steps.map((s) => "- [x] " + s));
    mutation.mutate({ kind, title, labels, body: lines.join("\n"), projectId: Number(v.项目) || undefined });
  }
  return (
    <form
      className="studio studio-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {!source && !skill && (
        <label>
          名称
          <input
            required
            maxLength={120}
            value={v.名称 ?? ""}
            onChange={(e) => change("名称", e.target.value)}
          />
        </label>
      )}
      {kind === "能力" && (
        <label>
          前置能力
          <select value={v.前置 ?? ""} onChange={(e) => change("前置", e.target.value)}>
            <option value="">无</option>
            {skills
              ?.filter((x) => x.id !== skill)
              .map((x) => (
                <option value={x.id} key={x.id}>
                  {x.title}
                </option>
              ))}
          </select>
        </label>
      )}
      {kind === "机会" && (
        <label>
          方向
          <select value={v.目标 ?? ""} onChange={(e) => change("目标", e.target.value)}>
            <option value="">暂未关联</option>
            {d.goals
              .filter((g) => g.stage === "active")
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {g.title}
                </option>
              ))}
          </select>
        </label>
      )}
      {["作品", "转折", "练习", "试验", "执行", "复测"].includes(kind) && (
        <label>
          项目
          <select value={v.项目 ?? ""} onChange={(e) => change("项目", e.target.value)}>
            <option value="">无</option>
            {d.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {steps.map((s, i) => (
        <label key={i}>
          <input
            type="checkbox"
            checked={done.includes(i)}
            onChange={(e) => check(e.target.checked ? [...done, i] : done.filter((j) => j !== i))}
          />
          {s}
        </label>
      ))}
      {forms[kind].map((k) => {
        const props = {
          value: v[k] ?? "",
          required: !optional.includes(k),
          onChange: (e: { target: { value: string } }) => change(k, e.target.value),
        };
        return (
          <label key={k}>
            {k}
            {optional.includes(k) ? "（可选）" : ""}
            {choices[k] ? (
              <select {...props}>
                <option value="">请选择</option>
                {choices[k].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            ) : long.includes(k) ? (
              <textarea {...props} maxLength={8000} placeholder={k === "步骤" ? "每行一个步骤" : undefined} />
            ) : (
              <input
                {...props}
                type={dates.includes(k) ? "date" : numbers.includes(k) ? "number" : "text"}
                min={
                  k === "间隔天数" || k === "每日下限分钟"
                    ? 1
                    : ["实际分钟", "投入小时"].includes(k)
                      ? 0
                      : undefined
                }
                max={k === "间隔天数" ? 365 : k.includes("分钟") ? 1440 : undefined}
                step={k === "间隔天数" ? 1 : "any"}
                maxLength={500}
              />
            )}
          </label>
        );
      })}
      <Button type="submit" variant="primary" disabled={mutation.isPending || done.length !== steps.length}>
        保存{kind}
      </Button>
    </form>
  );
}
const specs = {
  机会: ["机会池", "取舍", "/strategy", "战略地图"],
  流程: ["个人 SOP", "执行", "/templates", "项目模板"],
  作品: ["个人作品集", null, "/results", "成果库"],
  转折: ["人生里程碑", null, "/timeline", "成长时间线"],
  试验: ["成长实验室", "评估", "/experiments", "学习实验"],
  练习: ["刻意练习", "复测", "/skills", "能力地图"],
  底线: ["生活底线", "记录", "/energy", "精力记录"],
} as const;
type Category = keyof typeof specs;
export function Studio({ kind }: { kind: Category }) {
  const [title] = specs[kind];
  return (
    <Workspace
      title={title}
      actions={
        <Button asChild>
          <Link to={specs[kind][2]}>{specs[kind][3]}</Link>
        </Button>
      }
    >
      {(d) => <Shelf d={d} kind={kind} />}
    </Workspace>
  );
}
function Shelf({ d, kind }: { d: WorkData; kind: Category }) {
  const [expanded, expand] = useState(() => !window.matchMedia("(max-width: 1100px)").matches);
  const [sort, order] = useState("最近");
  const rows = d.events.filter((n) => n.kind === kind);
  const follow = specs[kind][1];
  const bySource = new Map<number, Entry[]>();
  for (const event of d.events) {
    if (event.kind !== follow) continue;
    const id = Number(field(event, "来源"));
    if (!bySource.has(id)) bySource.set(id, []);
    bySource.get(id)!.push(event);
  }
  const children = (n: Entry) => bySource.get(n.id) ?? [];
  const due = (n: Entry) => {
    const c = children(n)[0];
    return kind === "试验" && c
      ? ""
      : field(c ?? n, kind === "练习" ? "复测日" : kind === "机会" ? "复议日" : "验证日");
  };
  if (sort === "投入") rows.sort((a, b) => Number(field(a, "投入小时")) - Number(field(b, "投入小时")));
  if (sort === "日期") rows.sort((a, b) => (due(a) || "9999").localeCompare(due(b) || "9999"));
  if (kind === "转折") rows.sort((a, b) => field(b, "发生日").localeCompare(field(a, "发生日")));
  const qc = useQueryClient(),
    go = useNavigate();
  const start = useMutation({
    mutationFn: ({ id, learn }: { id: number; learn?: boolean }) =>
      api.post<{ id: number; questionId?: number }>(
        "/planning/opportunities/" + id + "/start" + (learn ? "?mode=learn" : ""),
        {},
      ),
    onSuccess: async (p) => {
      await Promise.all(
        ["notes", "projects", "entity-links", "task-learning", "tasks", "overview"].map((key) =>
          qc.invalidateQueries({ queryKey: [key] }),
        ),
      );
      go(p.questionId ? "/learning?question=" + p.questionId : "/projects/" + p.id);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="studio-grid">
      <Panel
        bodyClassName="studio-body"
        title={"新增" + kind}
        extra={
          rows.length > 0 ? (
            <Button size="sm" aria-expanded={expanded} onClick={() => expand(!expanded)}>
              {expanded ? "收起" : "展开"}
            </Button>
          ) : undefined
        }
      >
        {(expanded || !rows.length) && <Compose d={d} kind={kind} />}
      </Panel>
      <section className="flow">
        {["机会", "练习", "试验"].includes(kind) && (
          <div className="desk-tools">
            {["最近", "日期", ...(kind === "机会" ? ["投入"] : [])].map((s) => (
              <Button key={s} aria-pressed={sort === s} onClick={() => order(s)}>
                {s === "日期" ? "按到期日" : s === "投入" ? "按投入升序" : s}
              </Button>
            ))}
          </div>
        )}
        {!rows.length && (
          <Panel bodyClassName="studio-body" title="暂无记录">
            保存后可在此查看和跟进。
          </Panel>
        )}
        {rows.map((n) => {
          const list = children(n),
            latest = list[0],
            goal = d.goals.find((g) => g.id === Number(field(n, "目标")));
          const sleep = field(n, "维度") === "睡眠";
          const actual = (day: string) =>
            list.find((c) => c.day === day)
              ? Number(field(list.find((c) => c.day === day)!, "实际分钟"))
              : sleep
                ? d.sleep.find((s) => s.day === day)?.sleepMinutes
                : undefined;
          const floor = Number(field(n, "每日下限分钟"));
          const date = due(n);
          return (
            <Panel bodyClassName="studio-body" key={n.id} title={n.title} count={n.day}>
              <div className="studio">
                {goal && <Link to={"/goals?focus=" + goal.id}>{goal.title} ↗</Link>}
                {n.projects.map((id) => (
                  <Link key={id} to={"/projects/" + id}>
                    {d.projects.find((p) => p.id === id)?.name} ↗
                  </Link>
                ))}
                <p className="whitespace-pre-wrap">{n.body}</p>
                {date && (kind !== "机会" || !n.projects.length) ? (
                  <strong className={date <= d.today ? "text-yellow" : ""}>
                    {date <= d.today ? "到期，请复核" : "下次复核"} · {date}
                  </strong>
                ) : null}
                {kind === "底线" && (
                  <div>
                    {Array.from({ length: 7 }, (_, i) => after(d.today, i - 6))
                      .filter((day) => day >= n.day)
                      .map((day) => {
                        const x = actual(day);
                        return (
                          <div className="studio-row" key={day}>
                            {day}
                            <strong className={x != null && x < floor ? "text-yellow" : ""}>
                              {x == null ? "未记录" : x + " 分钟 · " + (x < floor ? "低于底线" : "达标")}
                            </strong>
                          </div>
                        );
                      })}
                    <Link to="/week">调整本周承诺 →</Link>
                  </div>
                )}
                {latest && (
                  <strong>
                    {kind === "试验"
                      ? "基线 " +
                        field(n, "基线") +
                        " → " +
                        field(latest, "实测值") +
                        " · " +
                        field(latest, "结论")
                      : kind === "流程"
                        ? "已执行 " + list.length + " 次"
                        : kind === "练习"
                          ? field(latest, "表现")
                          : field(latest, "选择")}
                  </strong>
                )}
                <div className="desk-tools">
                  <Link to={note(n.id)}>原始记录 ↗</Link>
                  {kind === "机会" && !n.projects.length && (!latest || field(latest, "选择") !== "放弃") && (
                    <>
                      <Button disabled={start.isPending} onClick={() => start.mutate({ id: n.id })}>
                        转为项目
                      </Button>
                      <Button
                        disabled={start.isPending}
                        onClick={() => start.mutate({ id: n.id, learn: true })}
                      >
                        建立学习项目与练习
                      </Button>
                    </>
                  )}
                  {kind === "作品" && (
                    <Button
                      onClick={() => download(n.title + ".md", "# " + n.title + "\n\n" + n.body + "\n")}
                    >
                      导出 Markdown
                    </Button>
                  )}
                </div>
                {follow && (
                  <details>
                    <summary>{follow === "执行" ? "开始执行" : "添加" + follow}</summary>
                    <Compose d={d} kind={follow} source={n} />
                  </details>
                )}
                {kind === "流程" && (
                  <details>
                    <summary>建立新版本</summary>
                    <Compose
                      key={n.id}
                      d={d}
                      kind="流程"
                      initial={{ 名称: n.title + " · 修订", 步骤: n.body, 前置: String(n.id) }}
                    />
                  </details>
                )}
                {field(n, "前置") && <Link to={note(Number(field(n, "前置")))}>上一版 →</Link>}
                {list.length > 0 && (
                  <details>
                    <summary>历史 · {list.length}</summary>
                    {list.map((c) => (
                      <div className="studio-row" key={c.id}>
                        <Link to={note(c.id)}>{c.day}</Link>
                        <p className="whitespace-pre-wrap">{c.body}</p>
                      </div>
                    ))}
                  </details>
                )}
              </div>
            </Panel>
          );
        })}
      </section>
    </div>
  );
}
