import { useFeedback, WorkspaceDialog } from "@/components/ui/overlays";
import { PasswordInput } from "@/components/ui/fields";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { Button } from "./ui";
import { QueryError } from "./ui/query-error";

type Mode="http"|"code"|"errcode";
type Attempt={key:string;name:string;event:string;dueDay:string;status?:string;canReplay:boolean;at?:string;retryAt?:string|null};
type Status={host:string|null;error?:string;sentAt?:string;mode?:Mode;attempts?:Attempt[]};

export function RenewalWebhook() {
  const [open, show] = useState(false);
  const [url, setUrl] = useState("");
  const [mode,setMode]=useState<Mode>("http");
  const [replay,setReplay]=useState<string[]>([]);
  const {message} = useFeedback();
  const qc = useQueryClient();
  const path = "/renewal-webhook";
  const status = useQuery({queryKey:[path],queryFn:()=>api.get<Status>(path)});
  const data=status.data;
  const sample=useQuery({queryKey:[path,"example"],queryFn:()=>api.get<object>(path+"/example"),enabled:open});
  const test=useMutation({
    mutationFn:()=>api.post<{token:string}>(path+"/test",{url:url.trim(),mode}),
    onError:(e:Error)=>void message.error(e.message),
  });
  const refresh=()=>qc.invalidateQueries({queryKey:[path],exact:true});
  const retry=useMutation({
    mutationFn:(key:string)=>api.post<Status>(path+"/retry",{key}),
    onSuccess:result=>qc.setQueryData([path],result),
    onError:(e:Error)=>{void refresh();void message.error(e.message)},
  });
  const reset=()=>{setUrl("");setReplay([]);test.reset()};
  const save = useMutation({
    mutationFn:(disable:boolean)=>disable ? api.del(path) : api.put(path,{url:url.trim(),mode,token:test.data?.token,replay}),
    onSuccess:(_,disable)=>{
      show(false); reset();
      void refresh();
      void message.success(disable ? "已关闭提醒推送" : "已启用到期推送");
    },
    onError:(e:Error)=>void message.error(e.message),
  });
  const sent=data?.attempts?.filter(row=>row.canReplay)??[];
  return <>
    <Button onClick={()=>{setMode(data?.mode??"http");show(true);void refresh()}}>Webhook{data?.error ? " · 异常" : data?.host ? " · 已启用" : ""}</Button>
    <WorkspaceDialog open={open} title="自动推送到期提醒" onCancel={()=>{if(!save.isPending&&!test.isPending){show(false);reset()}}}
      onOk={()=>{if(test.data&&!save.isPending)save.mutate(false)}} okText="确认启用" okButtonProps={{disabled:!test.data||test.isPending}} cancelText="取消" confirmLoading={save.isPending}>
      <div className="cycle-form" style={{display:"grid",gap:14}}>
        {data?.host && <div>已连接 {data.host} · {data.sentAt ? "最近投递 "+new Date(data.sentAt).toLocaleString() : "尚无成功投递"}</div>}
        {status.isError&&<QueryError retry={status.refetch}/>}
        {data?.error && <span role="alert">{data.error}</span>}
        <fieldset className="desk-stack min-w-0" disabled={test.isPending||save.isPending}>
          <PasswordInput autoComplete="off" aria-label="接收地址" placeholder="公网 HTTPS Webhook 地址" value={url}
            onChange={e=>{setUrl(e.target.value);setReplay([]);test.reset()}} />
          <label>回执规则 <select value={mode} onChange={e=>{setMode(e.target.value as Mode);test.reset()}}>
            <option value="http">仅确认 HTTP 2xx</option><option value="code">HTTP 2xx 且 JSON code 为 0</option><option value="errcode">HTTP 2xx 且 JSON errcode 为 0</option>
          </select></label>
          <details><summary>查看匿名试发内容</summary>
            {sample.isError?<QueryError retry={sample.refetch}/>:<pre className="whitespace-pre-wrap break-all">{sample.data?JSON.stringify(sample.data,null,2):"读取中…"}</pre>}
          </details>
          <div className="desk-tools"><Button size="sm" disabled={!url.trim()} onClick={()=>test.mutate()}>匿名试发</Button>
            {test.data&&<span role="status">回执检查通过，请在 5 分钟内确认启用。</span>}
            {test.isError&&<span role="alert">{test.error.message}</span>}
          </div>
        </fieldset>
        {sent.length>0&&<details>
          <summary>换地址时补发 · {sent.length} 条已发送</summary>
          <p>选中的提醒会发往新地址。默认保留已发送状态。</p>
          {sent.map(row=><label key={row.key} className="block">
            <input type="checkbox" disabled={!url.trim()||save.isPending||(!replay.includes(row.key)&&replay.length>=200)}
              checked={replay.includes(row.key)} onChange={e=>setReplay(e.target.checked?[...replay,row.key]:replay.filter(k=>k!==row.key))}/>
            {" "+row.name} · {row.dueDay}
          </label>)}
        </details>}
        {!!data?.attempts?.some(row=>row.status)&&<details>
          <summary>逐项投递状态</summary>
          <div className="max-h-56 overflow-auto">
            {data.attempts.filter(row=>row.status).map(row=><div key={row.key} className="py-2">
              <b>{row.name} · {row.dueDay}</b> · {row.event==="renewal.upcoming"?"提前提醒":"到期提醒"}
              <div>{row.status==="sent"?"已发送":row.status==="failed"?"失败":"等待发送"}{row.at?" · "+new Date(row.at).toLocaleString():""}</div>
              {row.retryAt&&<div className="desk-tools"><small>预计重试 {new Date(row.retryAt).toLocaleString()}</small>
                <Button size="sm" disabled={retry.isPending} onClick={()=>retry.mutate(row.key)}>重试此条</Button>
              </div>}
            </div>)}
          </div>
        </details>}
        <small>每 15 分钟检查一次，逾期 7 天内补发到期提醒。正式提醒含名称、类别和日期，省略备注。</small>
        {data?.host && <Button disabled={save.isPending} onClick={()=>save.mutate(true)}>关闭并移除地址</Button>}
      </div>
    </WorkspaceDialog>
  </>;
}
