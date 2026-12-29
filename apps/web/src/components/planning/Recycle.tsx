import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../../lib/api";
import { Button, Loading } from "../ui";
import { QueryError } from "../ui/query-error";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
type Item = { token: string; title: string; label: string; expires: number };
export function Recycle() {
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const [open, set] = useState(params.has("recycle"));
  const list = useQuery({
    queryKey: ["recycle"],
    queryFn: () => api.get<Item[]>("/recycle"),
    enabled: open,
    staleTime: 0,
    refetchInterval: open ? 30000 : false,
  });
  const restore = useMutation({
    mutationFn: (token: string) => api.post("/recycle/" + token),
    onSuccess: async () => {
      await qc.invalidateQueries();
      toast.success("已恢复");
    },
    onError: (e: Error) => {
      toast.error(e.message);
      void list.refetch();
    },
  });
  return (
    <details className="plan-fold" open={open} onToggle={(e) => set(e.currentTarget.open)}>
      <summary>回收站</summary>
      <small>
        最近 50 次删除，保留 30
        分钟。服务重启或整库替换后清空。从下方选择要恢复的记录。
      </small>
      {open &&
        (list.isError ? (
          <QueryError retry={list.refetch} />
        ) : !list.data ? (
          <Loading />
        ) : (
          <div className="plan-scroll">
            {!list.data.length && <p>暂无可恢复内容</p>}
            {list.data.map((r) => (
              <div className="plan-line" key={r.token}>
                <span className="flex-1 break-all">
                  {r.label} · {r.title}
                </span>
                <small>{new Date(r.expires).toLocaleTimeString()} 到期</small>
                <Button disabled={restore.isPending} onClick={() => restore.mutate(r.token)}>
                  恢复
                </Button>
              </div>
            ))}
          </div>
        ))}
    </details>
  );
}
