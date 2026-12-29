import { growthSections, reportBody, reportSections, workSections, type ReportSection } from "@lifeos/shared";
import type { WeeklyReport } from "../../lib/types";
import { Button } from "../ui";
const names = {
  tasks: "任务",
  habits: "习惯",
  notes: "笔记数",
  focus: "专注时长",
  areas: "领域名称与时间",
  ledger: "财务",
  health: "健康",
};

export function ReportPreview({
  report,
  text,
  sections,
  change,
  disabled,
}: {
  report: WeeklyReport;
  text: string;
  sections: ReportSection[];
  change: (value: ReportSection[]) => void;
  disabled: boolean;
}) {
  const personal = sections.includes("health") || sections.includes("ledger");
  return (
    <details className="mt-3 min-w-0">
      <summary className="cursor-pointer text-sm">
        归档预览 · {personal ? "含财务或健康" : "不含财务和健康统计"}
      </summary>
      <fieldset className="grid gap-3 py-3 min-w-0" disabled={disabled}>
        <div className="desk-tools">
          <Button size="sm" onClick={() => change(workSections)}>
            工作模板
          </Button>
          <Button size="sm" onClick={() => change(growthSections)}>
            成长模板
          </Button>
        </div>
        <div className="desk-tools">
          {reportSections.map((k) => (
            <label key={k} className="flex items-center gap-1 py-1">
              <input
                type="checkbox"
                checked={sections.includes(k)}
                onChange={(e) => change(e.target.checked ? [...sections, k] : sections.filter((s) => s !== k))}
              />
              {names[k]}
            </label>
          ))}
        </div>
        <small>控制本周期归档和 Markdown 导出的统计，离开页面后恢复默认。手写内容会保留，分享前请检查正文和引用。</small>
        <pre
          aria-label="归档正文"
          className="whitespace-pre-wrap break-all text-sm max-h-64 overflow-auto"
          tabIndex={0}
        >
          {reportBody(report, text, sections)}
        </pre>
      </fieldset>
    </details>
  );
}
