import { useState } from "react";
import { useLocation, Link } from "react-router-dom";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { Sheet } from "@/components/ui/overlays";
import { NAV_MODULES, ROUTE_TITLES } from "./nav-config";

type Pathway = [string, ...[string, string][]];
const paths: Pathway[] = [
  [
    "把目标变成成果",
    ["/goals", "写下一个可验证的结果，定好目标值和期限。"],
    ["/projects", "关联目标，拆出里程碑和第一项任务。"],
    ["/week", "选定本周要交付的部分。"],
    ["/", "完成今天最关键的一步，记录实际进展。"],
    ["/results", "核对交付物，留下链接、数据或反馈。"],
    ["/reports", "对照目标和证据，决定下周继续或调整什么。"],
  ],
  [
    "确定年度方向",
    ["/vision", "描述三年后想过的生活。"],
    ["/areas", "划分工作、学习、健康等长期责任。"],
    ["/opportunities", "收集可选方向，挑出最值得投入的一项。"],
    ["/annual", "明确今年要实现的变化。"],
    ["/goals", "用可衡量的关键结果定义成功。"],
    ["/strategy", "检查目标、项目和任务之间是否连通。"],
  ],
  [
    "把任务排进日程",
    ["/inbox", "把零散想法整理成可执行的动作。"],
    ["/projects", "进入对应项目，设置任务依赖和迭代。"],
    ["/milestones", "确认交付节点与截止日期。"],
    ["/projects?schedule=all", "对照多个项目调整排期。"],
    ["/calendar", "在周视图为任务留出具体时间。"],
    ["/", "按计划执行，完成后勾选。"],
  ],
  [
    "处理项目阻塞",
    ["/portfolio", "比较在做的项目，先决定优先级。"],
    ["/project-health", "定位延期或停滞的项目。"],
    ["/actions", "找出被阻塞的动作和前置任务。"],
    ["/tasks", "调整任务优先级和截止日期，明确下一步。"],
    ["/projects", "回到项目看板核对状态。"],
  ],
  [
    "从阅读到应用",
    ["/reading", "订阅主题源，读一篇文章并标注重点。"],
    ["/reading?words=1", "外语阅读时复习生词和原句，可跳过。"],
    ["/resources", "整理值得重复使用的参考资料。"],
    ["/learning", "把阅读收获改写成一个学习问题。"],
    ["/practice", "用实际任务检验能否独立完成。"],
  ],
  [
    "突破能力瓶颈",
    ["/skills", "选一项妨碍项目推进的能力。"],
    ["/bottlenecks", "记录具体卡点和发生场景。"],
    ["/lab", "提出一种可以验证的改进方法。"],
    ["/experiments", "选择任务，写下问题和验证条件。"],
    ["/practice", "反复练习并记录变化。"],
    ["/results", "用前后对比判断是否突破。"],
  ],
  [
    "复用项目经验",
    ["/projects", "选一个做完或值得回顾的项目。"],
    ["/notes?view=project", "写下关键过程和踩过的坑。"],
    ["/notes", "整理可复用的笔记，按需导出 Markdown。"],
    ["/sop", "提炼下次可直接执行的步骤。"],
    ["/templates", "将重复的项目结构整理成模板。"],
  ],
  [
    "整理个人作品",
    ["/results", "选择有证据的真实交付。"],
    ["/showcase", "写清问题、行动和产生的效果。"],
    ["/turns", "标出改变方向的重要事件。"],
    ["/timeline", "按时间回看积累和转折。"],
  ],
  [
    "复盘一次决策",
    ["/diary", "记下当天发生的事实和感受。"],
    ["/decisions", "写清选择、依据和预期。"],
    ["/reports", "比较实际结果与预期。"],
    ["/coach", "追问偏差原因，定一个改进动作。"],
    ["/principles", "把反复有效的判断写成原则。"],
    ["/calibration", "长期回看，检验原则是否仍适用。"],
  ],
  [
    "调整精力分配",
    ["/health", "记录身体状态。"],
    ["/energy", "标记高效时段与消耗来源。"],
    ["/investment", "看时间实际投向了哪里。"],
    ["/balance", "检查是否长期忽略重要领域。"],
    ["/limits", "明确必须守住的生活底线。"],
    ["/week", "重新分配下周时间。"],
  ],
  [
    "管理日常开支",
    ["/ledger", "导入钱迹账单，核对收支和固定支出。"],
    ["/renewals", "登记需要续费的项目和到期日。"],
    ["/week", "每周检查即将到期的事项。"],
  ],
  [
    "配置服务提醒",
    ["/monitors", "添加需要跟踪的服务或指标。"],
    ["/integrations", "核对接入方式与授权范围。"],
    ["/automation", "检查自动化条件与执行状态。"],
  ],
  [
    "安全调整工作台",
    ["/backup", "导出备份，另存到独立设备。"],
    ["/preferences", "按使用习惯调整工作台。"],
    ["/settings-history", "核对配置变更，需要时恢复历史设置。"],
  ],
];
const labels = new Map(
  NAV_MODULES.flatMap((m) => m.items.map((i) => [i.key, i.label] as const)),
);
export default function WorkflowGuide({ close }: { close: () => void }) {
  const { pathname, search, state } = useLocation();
  const route =
    Array.from(labels.keys()).find(
      (k) =>
        k.startsWith(pathname + "?") &&
        Array.from(new URLSearchParams(k.split("?")[1]).entries()).every(
          ([key, value]) => new URLSearchParams(search).get(key) === value,
        ),
    ) ?? (pathname.startsWith("/projects/") ? "/projects" : pathname);
  const [choice, setChoice] = useState<number | undefined>(() =>
    typeof state?.guide === "number" && paths[state.guide]
      ? state.guide
      : undefined,
  );
  const index =
    choice ??
    Math.max(
      0,
      paths.findIndex(([, ...steps]) => steps.some(([key]) => key === route)),
    );
  const [name, ...steps] = paths[index]!;
  return (
    <Sheet open title="使用路径" width="min(410px, 100vw)" onClose={close}>
      <label className="block text-sm">
        你想完成什么？
        <div className="relative mt-2">
          <select
            aria-label="选择使用路径"
            className="w-full appearance-none rounded border border-[var(--line)] bg-transparent p-3 text-base font-semibold"
            value={index}
            onChange={(e) => setChoice(+e.target.value)}
          >
            {paths.map(([label], i) => (
              <option key={label} value={i}>
                {label}
              </option>
            ))}
          </select>
          <ChevronDown
            size={16}
            className="pointer-events-none absolute right-3 top-4"
          />
        </div>
      </label>
      <ol aria-label={name} className="mt-4">
        {steps.map(([key, how], i) => (
          <li key={key} className="relative">
            {i < steps.length - 1 && (
              <span className="absolute left-[22px] top-6 h-full border-l border-[var(--line)]" />
            )}
            <Link
              to={key}
              state={{ guide: index }}
              onClick={close}
              aria-current={key === route ? "step" : undefined}
              className="group relative flex gap-3 rounded px-2 py-3 hover:bg-[var(--line)] focus-visible:outline"
            >
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded bg-[var(--text)] font-mono text-xs text-[var(--bg)]">
                {String(i + 1).padStart(2, "0")}
              </span>
              <span className="flex-1">
                <b className="flex items-center gap-2 leading-7">
                  {labels.get(key) ?? ROUTE_TITLES[key] ?? "任务"}
                  {key === route ? (
                    <small className="text-yellow">当前页</small>
                  ) : (
                    <ArrowUpRight size={14} />
                  )}
                </b>
                <span className="block text-sm leading-6 text-[var(--text-2)]">
                  {how}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </Sheet>
  );
}
