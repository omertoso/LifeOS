import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { api } from "../../lib/api";
import type { Note } from "../../lib/types";
import { useWritingDraft, saveShortcut } from "../../hooks/useWritingDraft";
import { Textarea } from "../ui/fields";
import { Button } from "../ui";
import { QueryError } from "../ui/query-error";

export function Afterwords({ note }: { note: Note }) {
  const cache = useWritingDraft<{ text: string; version: string }>("report.afterwords");
  const key = note.reportKey + "." + note.id;
  const [draft, setDraft] = useState(() => cache.read(key));
  const stale = !!draft && draft.version !== note.updatedAt;
  const qc = useQueryClient();
  const url = "/notes/" + note.id + "/afterwords";
  const list = useQuery({
    queryKey: ["notes", "afterwords", note.id],
    queryFn: () => api.get<Pick<Note, "id" | "title" | "createdAt">[]>(url),
  });
  const save = useMutation({
    mutationFn: () => api.post(url, { text: draft?.text, expectedUpdatedAt: draft?.version }),
    onSuccess: () => {
      cache.write(key);
      setDraft(undefined);
      void qc.invalidateQueries({ queryKey: ["notes"] });
      void qc.invalidateQueries({ queryKey: ["note-tags"] });
      toast.success("已保存后记和当前原文");
    },
    onError: (e: Error) => {
      toast.error(e.message);
      void qc.invalidateQueries({ queryKey: ["notes"] });
    },
  });
  function change(text: string) {
    const value = text ? { text, version: note.updatedAt } : undefined;
    setDraft(value);
    cache.write(key, value);
  }
  const blocked = stale || save.isPending || !draft?.text.trim();
  return (
    <details className="my-2 text-sm">
      <summary className="cursor-pointer">复盘后记 · {list.data?.length ?? 0}</summary>
      <div className="grid gap-2 py-2">
        <small>正文随复盘更新。后记会单独保留日期与此刻的原文。</small>
        {list.isError && <QueryError retry={list.refetch} />}
        {list.data?.map((n) => (
          <Link key={n.id} to={"/notes?note=" + n.id}>
            {n.title} →
          </Link>
        ))}
        <Textarea
          rows={3}
          maxLength={2000}
          aria-label="后记内容"
          placeholder="回头看，有什么新的判断？"
          value={draft?.text ?? ""}
          readOnly={save.isPending || stale}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") e.stopPropagation();
            saveShortcut(e, () => {
              if (!blocked) save.mutate();
            });
          }}
        />
        {stale && (
          <div role="alert">
            原文已更新，请先核对。
            <Button size="sm" onClick={() => change(draft!.text)}>
              已核对新原文
            </Button>
          </div>
        )}
        <div className="desk-tools">
          <Button size="sm" disabled={blocked} onClick={() => save.mutate()}>
            保存后记
          </Button>
          {!save.isPending && cache.status(key, () => setDraft(undefined))}
        </div>
      </div>
    </details>
  );
}
