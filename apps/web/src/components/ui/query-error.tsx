import { AlertTriangle } from "lucide-react";
import { Button } from "./button";

export function QueryError({ retry, message = "数据加载失败" }: { retry: () => unknown; message?: string }) {
  return (
    <div role="alert" className="flex items-center justify-center gap-3 p-5 text-dim">
      <AlertTriangle aria-hidden className="text-orange" />
      <span>{message}</span>
      <Button size="sm" onClick={() => void retry()}>
        重试
      </Button>
    </div>
  );
}
