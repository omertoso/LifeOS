import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button, Panel } from "../components/ui";
import { current } from "../lib/snapshots";
import { enabled, remote, disable, start, sync, syncStatus } from "../lib/sync";
export function SyncPanel() {
  const [status, set] = useState(syncStatus),
    [busy, pending] = useState(false);
  const [preview, show] = useState<Awaited<ReturnType<typeof remote>>>();
  useEffect(() => {
    const handler = () => set(syncStatus());
    window.addEventListener("preferences:status", handler);
    return () => window.removeEventListener("preferences:status", handler);
  }, []);
  async function run(mode?: "pull" | "push") {
    pending(true);
    try {
      if (!mode) {
        show(await remote());
        return;
      }
      await sync(mode, preview?.version);
      start();
      show(undefined);
      toast.success("已启用偏好同步");
    } catch (e) {
      toast.error((e as Error).message);
      show(undefined);
    } finally {
      pending(false);
    }
  }
  const local = current().values;
  return (
    <Panel title="跨设备偏好" count={enabled() ? "已启用" : "已关闭"} bodyClassName="studio-body">
      <div className="studio">
        <p>
          仅同步到当前 LifeOS
          服务，配置包含模板名称和编号。草稿、正文和页签留在本机。启用后自动检查，冲突时保留两端版本。
        </p>
        {status && <p role="status">{status}</p>}
        <div className="desk-tools">
          <Button disabled={busy} onClick={() => run()}>
            核对两端配置
          </Button>
          {enabled() && (
            <Button
              disabled={busy}
              onClick={() => {
                disable();
                show(undefined);
                set("已暂停");
              }}
            >
              停止同步
            </Button>
          )}
        </div>
        {preview && (
          <>
            <p>
              本机 {Object.keys(local).length} 组 · 服务端 {Object.keys(preview.values).length} 组
            </p>
            {[...new Set([...Object.keys(local), ...Object.keys(preview.values)])]
              .filter((k) => JSON.stringify(local[k]) !== JSON.stringify(preview.values[k]))
              .map((k) => (
                <details key={k}>
                  <summary>{k}</summary>本机 {JSON.stringify(local[k]) ?? "无"}
                  <br />
                  服务端 {JSON.stringify(preview.values[k]) ?? "无"}
                </details>
              ))}
            <div className="desk-tools">
              <Button disabled={busy} onClick={() => run("push")}>
                {preview.version ? "用本机替换服务端并同步" : "上传本机并同步"}
              </Button>
              {preview.version && (
                <Button disabled={busy} onClick={() => run("pull")}>
                  用服务端替换本机并同步
                </Button>
              )}
              <Button onClick={() => show(undefined)}>取消</Button>
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
