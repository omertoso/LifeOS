import { useFeedback, ConfirmAction } from "@/components/ui/overlays";
import { useState, type KeyboardEvent } from "react";
import { Button } from "../components/ui";

// 私人文字只在当前标签页的会话中暂存，不跨设备或跨标签共享。
export function useWritingDraft<T>(area: string) {
  const { message } = useFeedback();
  const prefix = "lifeos.draft." + area + ".";
  const [failed, setFailed] = useState(false);
  const [, setRevision] = useState(0);
  function read(key: string): T | undefined {
    try {
      const raw = sessionStorage.getItem(prefix + key);
      return raw === null ? undefined : JSON.parse(raw);
    } catch { return undefined; }
  }
  function write(key: string, value?: T) {
    try {
      if (value === undefined) sessionStorage.removeItem(prefix + key);
      else sessionStorage.setItem(prefix + key, JSON.stringify(value));
      setFailed(false);
      setRevision(n => n + 1);
    } catch {
      if (!failed) void message.warning("草稿暂存失败，请先保存再离开");
      setFailed(true);
    }
  }
  function status(key: string, discard: () => void) {
    if (failed) return <small role="alert">未暂存</small>;
    if (read(key) === undefined) return null;
    return <ConfirmAction title="丢弃这份草稿？" okText="丢弃" cancelText="取消"
      onConfirm={() => { write(key); discard(); }}>
      <Button size="sm" title="仅在当前标签页保留，关闭后清除" ariaLabel="丢弃草稿">草稿 · 丢弃</Button>
    </ConfirmAction>;
  }
  return { read, write, status };
}

export function saveShortcut(event: KeyboardEvent, save: () => void) {
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s") return;
  event.preventDefault();
  if (!event.repeat && !event.nativeEvent.isComposing && event.keyCode !== 229) save();
}
