import {watchProgress} from "../planning/rules";
import { lazy, Suspense, createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "../../lib/api";
import type { Task } from "../../lib/types";
const Capture = lazy(() => import("./dialogs").then((m) => ({ default: m.Capture })));
const Focus = lazy(() => import("./dialogs").then((m) => ({ default: m.Focus })));

import { readLocal, writeLocal } from "../../lib/local";
export { readLocal, writeLocal };
export interface Session {
  taskId: number;
  title: string;
  started: string;
  running: number | null;
  elapsed: number;
  notes: string;
  evidence?: { goal: number; kind: string };
  next: string;
}
const ctx = createContext<{ capture: () => void; focus: (id: number) => void; session?: Session } | null>(null);
export function useDesk() {
  return useContext(ctx)!;
}
const key = "focus.v1";
export function Desk({ children }: { children: ReactNode }) {
  const location = useLocation();
  const qc = useQueryClient();
  useEffect(()=>watchProgress(qc),[qc]);
  useEffect(()=>{
    function deleted(e:Event){
      const token=(e as CustomEvent).detail
      if(typeof token!=="string"||!/^[a-f0-9-]{36}$/.test(token))return
      void qc.invalidateQueries({queryKey:["recycle"]})
      toast("已移至限时回收站",{duration:8000,action:{label:"撤销",onClick:async()=>{
        try{await api.post("/recycle/"+token);await qc.invalidateQueries();toast.success("已恢复")}
        catch(error){toast.error((error as Error).message)}
      }}})
    }
    window.addEventListener("lifeos:recycle",deleted)
    return ()=>window.removeEventListener("lifeos:recycle",deleted)
  },[qc]);
  const [collect, setCollect] = useState(false);
  const [show, setShow] = useState(false);
  const [session, setSession] = useState(() => readLocal<Session | undefined>(key, undefined));
  function update(s?: Session) {
    writeLocal(key, s);
    setSession(s);
    if (!s) setShow(false);
  }
  useEffect(() => {
    const sync = (e: StorageEvent) => {
      if (e.key === "lifeos." + key) {
        const next = readLocal<Session | undefined>(key, undefined);
        setSession(next);
        if (!next) setShow(false);
      }
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  async function focus(id: number) {
    if (session) {
      if (session.taskId !== id) toast.info("先保存当前专注，再开始另一项");
      setShow(true);
      return;
    }
    try {
      const task = await api.get<Task>("/tasks/" + id);
      if (task.doneAt) {
        toast.info("该任务已完成");
        return;
      }
      if (readLocal(key, null)) return;
      update({
        taskId: id,
        title: task.title,
        started: new Date().toISOString(),
        running: Date.now(),
        elapsed: 0,
        notes: "",
        next: "",
      });
      setShow(true);
    } catch {
      toast.error("无法打开任务");
    }
  }
  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (e.repeat || e.isComposing || e.altKey || e.shiftKey || e.defaultPrevented) return;
      const el = e.target;
      if (!(el instanceof HTMLElement)) return;
      const typing = el.closest("input,textarea,select,[contenteditable=true]");
      const mod = e.ctrlKey || e.metaKey;
      if (e.key.toLowerCase() === "j" && (mod || (!typing && show))) {
        e.preventDefault();
        setCollect(true);
        return;
      }
      if (mod || typing || document.querySelector(".work-window,.work-menu,.work-list")) return;
      if (e.key === "c" && !document.querySelector('[role="dialog"],[role="menu"]')) {
        e.preventDefault();
        setCollect(true);
        return;
      }
      if (e.key.toLowerCase() === "f") {
        const task =
          el.closest<HTMLElement>("[data-task-check]") ??
          el.closest(".trow,.kb-card,.tl-line,.row")?.querySelector<HTMLElement>("[data-task-check]");
        const id = Number(task?.dataset.taskCheck ?? session?.taskId);
        if (id) {
          e.preventDefault();
          void focus(id);
        }
      }
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  });
  const projectId = Number(location.pathname.match(/^\/projects\/(\d+)(?:\/wiki)?$/)?.[1]) || undefined;
  return (
    <ctx.Provider value={{ capture: () => setCollect(true), focus, session }}>
      {children}
      <Suspense fallback={null}>
        {show && session && (
          <Focus
            session={session}
            update={update}
            close={() => setShow(false)}
            blocked={collect}
            refreshed={() => void qc.invalidateQueries()}
          />
        )}
        {collect && <Capture projectId={projectId} close={() => setCollect(false)} />}
      </Suspense>
    </ctx.Provider>
  );
}
