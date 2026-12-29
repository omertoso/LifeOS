import { BarChart, Bar, ResponsiveContainer, XAxis, Tooltip } from "recharts";
import type { LedgerSummary } from "../../lib/types";
import { yuan } from "../../lib/format";

export default function TrendBars({ trend }: { trend: LedgerSummary["trend"] }) {
  return (
    <figure>
      <figcaption className="sr-only">
        {trend.map((t) => t.month + " 收入 " + yuan(t.incomeYuan) + " 支出 " + yuan(t.expenseYuan)).join("，")}
      </figcaption>
      <ResponsiveContainer width="100%" height={142}>
        <BarChart data={trend} accessibilityLayer>
          <XAxis
            dataKey="month"
            axisLine={false}
            tickLine={false}
            tick={{ fill: "var(--text-3)", fontSize: 12 }}
            tickFormatter={(month) => month.slice(5) + "月"}
          />
          <Tooltip
            cursor={{ fill: "var(--surface-hover)" }}
            formatter={(n) => yuan(Number(n))}
            contentStyle={{ background: "var(--surface)", border: "1px solid var(--line-2)", fontSize: 13 }}
          />
          <Bar name="收入" dataKey="incomeYuan" fill="var(--blue)" maxBarSize={14} isAnimationActive={false} />
          <Bar name="支出" dataKey="expenseYuan" fill="var(--text-2)" maxBarSize={14} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </figure>
  );
}
