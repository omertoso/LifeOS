import { LearningSkills } from "./LearningSkills";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "../ui";
import { LearningSchedule } from "./LearningSchedule";
import { LearningSources } from "./LearningSources";
import { LearningPractice } from "./LearningPractice";

export function LearningActions({ question }: { question: number }) {
  const download = useMutation({
    mutationFn: async () => (await import("../../lib/learning-markdown")).exportLearning(question),
    onSuccess: (missing) => {
      if (missing) toast.warning(`已生成 Markdown，文中标出了 ${missing} 项不可用的关联记录或来源`);
      else toast.success("已生成学习历程 Markdown");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <div className="desk-stack min-w-0">
      <LearningSkills question={question} />
      <LearningSources question={question} />
      <LearningPractice question={question} />
      <LearningSchedule question={question} />
      <div className="desk-tools">
        <Button size="sm" disabled={download.isPending} onClick={() => download.mutate()}>
          {download.isPending ? "整理中…" : "导出学习历程 .md"}
        </Button>
        <small>仅导出已保存的记录，含来源路径与本机链接。</small>
      </div>
    </div>
  );
}
