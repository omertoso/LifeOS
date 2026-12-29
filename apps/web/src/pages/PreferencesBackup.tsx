import {SyncPanel} from "./SyncPanel";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button, Panel } from "../components/ui";
import { PageHead } from "../components/layout/PageHead";
import { current, historyList, restore, download, parseSnapshot, type Snapshot } from "../lib/snapshots";
export default function PreferencesBackup() {
  const [,refresh]=useState(0)
  useEffect(()=>{const update=()=>refresh(n=>n+1);window.addEventListener("preferences:status",update);return()=>window.removeEventListener("preferences:status",update)},[])
  const [pending, set] = useState<Snapshot>();
  let s: Snapshot, rows: Snapshot[];
  try {
    s = current();
    rows = historyList();
  } catch {
    return <p role="alert">本地设置无法读取，请保留浏览器数据并检查存储权限。</p>;
  }
  return (
    <>
      <PageHead
        title="配置与恢复"
        actions={
          <Button asChild>
            <Link to="/backup">数据库备份</Link>
          </Button>
        }
      />
      <div className="flow"><SyncPanel/>
        <Panel bodyClassName="studio-body" title="工作台偏好">
          <div className="studio">
            <p>
              共 {Object.keys(s.values).length}{" "}
              组。包含导航、收藏、当日重点、周重点、周容量、估时、项目排序、模板、提醒规则与智能视图。仅在同一套
              LifeOS 数据间迁移，文件包含项目名称和编号，请妥善保管。
            </p>
            <Button
              onClick={() =>
                download(
                  "LifeOS-" + s.date.slice(0, 10) + ".json",
                  JSON.stringify({ ...s, format: "LifeOS-preferences/1" }, null, 2),
                )
              }
            >
              导出配置
            </Button>
            <label>
              导入预览
              <input
                type="file"
                accept=".json"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  set(undefined);
                  if (file)
                    try {
                      if (file.size > 2000000) throw Error();
                      set(parseSnapshot(await file.text()));
                    } catch {
                      toast.error("配置无效，未导入");
                    }
                }}
              />
            </label>
            {pending && (
              <div role="alert">
                将用 {new Date(pending.date).toLocaleString()} 的 {Object.keys(pending.values).length}{" "}
                组配置替换当前偏好，保留恢复前快照。
                <Button
                  onClick={() => {
                    try {
                      restore(pending);
                      location.reload();
                    } catch {
                      toast.error("恢复失败，请检查存储空间");
                    }
                  }}
                >
                  确认恢复
                </Button>
                <Button onClick={() => set(undefined)}>取消</Button>
              </div>
            )}
          </div>
        </Panel>
        <Panel bodyClassName="studio-body" title="最近 12 次修改前的快照">
          {!rows.length && "暂无历史"}
          {rows.map((r, i) => (
            <div className="studio-row" key={i}>
              {new Date(r.date).toLocaleString()} · {Object.keys(r.values).length} 组
              <Button onClick={() => set(r)}>选择版本</Button>
            </div>
          ))}
        </Panel>
      </div>
    </>
  );
}
