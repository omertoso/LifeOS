import { checkpoint, tracked } from "./snapshots";
import { toast } from "sonner";
export function readLocal<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem("lifeos." + key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}
export function writeLocal(key: string, value: unknown) {
  try {
    if (
      tracked(key) &&
      localStorage.getItem("lifeos." + key) !== (value == null ? null : JSON.stringify(value))
    ) {
      try {
        checkpoint();
      } catch {
        toast.warning("无法创建偏好历史快照");
      }
    }
    if (value == null) localStorage.removeItem("lifeos." + key);
    else localStorage.setItem("lifeos." + key, JSON.stringify(value));
    if(tracked(key))window.dispatchEvent(new Event("preferences:changed"));
  } catch {
    toast.warning("浏览器无法保存工作进度", { id: "local-error" });
  }
}
