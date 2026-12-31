import { commitmentIndex } from "../goals/commitments";
import { assertCanComplete } from "../tasks/hierarchy-completion";
import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  Get,
  Query,
  Param,
  ParseIntPipe,
  Body,
  ConflictException,
  BadRequestException,
  Controller,
  NotFoundException,
  Post,
} from "@nestjs/common";
import { z } from "zod";
import { PrismaService } from "../../prisma/prisma.service";
import { ZodPipe } from "../../common/zod.pipe";

import { localDay, isRealDay } from "@lifeos/shared";
import { isOutcome } from "../goals/outcomes";
import {areaState,focusHeader,parseWeek,weekPrefix} from "./metadata";
const id = z.number().int().positive();
const Organize = z.object({
  ids: z.array(id).min(1).max(50),
  action: z.enum(["task", "archive"]),
  projectId: id.optional(),
});
const decisionKey = "week-decision/";
const Decision = z.object({
  monday: z.string().refine(isRealDay),
  project: id,
  revision: z.string().length(64),
  previous: id.nullable(),
  choice: z.enum(["保留","缩小","推迟"]),
  reason: z.string().trim().min(1).max(800),
  minutes: z.number().int().nonnegative().safe(),
  missing: z.number().int().nonnegative(),
  available: z.number().int().min(0).max(10080).nullable(),
});
const digest = (data:unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const WeekPlan = z.object({
  monday: z.string().refine(day => isRealDay(day) && new Date(day + "T00:00:00").getDay() === 1),
  ideal: z.number().int().min(0).max(10080),
  protectedMinutes: z.number().int().min(0).max(10080),
  reason: z.string().trim().min(1).max(500),
  expected: id.nullable(),
  areaVersion: z.string().datetime(),
  expectedNote: z.string().datetime().nullable(),
}).refine(v => v.protectedMinutes <= v.ideal, "保底时间不能超过理想投入");
const Session = z.object({
  taskId: id,
  started: z.string().datetime(),
  seconds: z.number().int().nonnegative(),
  notes: z.string().max(16000),
  next: z.string().max(1000),
  complete: z.boolean(),
  evidence: z.object({ goal: id, kind: z.enum(["work", "feedback", "obstacle"]) }).optional(),
});

@Controller("workbench")
export class WorkbenchController {
  constructor(private readonly db: PrismaService) {}
  @Get("wiki/:projectId")
  async wiki(
    @Param("projectId", ParseIntPipe) projectId: number,
    @Query("q") q?: string,
    @Query("note") note?: string,
    @Query("available") available?: string,
    @Query("includeBody") includeBody?: string,
  ) {
    const project = await this.db.project.findUnique({
      where: { id: projectId },
      select: { id: true, name: true },
    });
    if (!project) throw new NotFoundException("项目不存在");
    const edges = await this.db.entityLink.findMany({
      where: {
        OR: [
          { sourceType: "project", sourceId: projectId, targetType: "note" },
          { targetType: "project", targetId: projectId, sourceType: "note" },
        ],
      },
      select: { id: true, sourceType: true, sourceId: true, targetId: true, relation: true },
    });
    const links = new Map(edges.map((e) => [e.sourceType === "note" ? e.sourceId : e.targetId, ["week_decision","quarter_project","learning_project","learning_task"].includes(e.relation) ? undefined : e.id]));
    if (note !== undefined) {
      const id = Number(note);
      if (!links.has(id)) throw new NotFoundException("笔记未关联此项目");
      const record = await this.db.note.findUnique({ where: { id } });
      if (!record || areaState(record.tags)) throw new NotFoundException("文档不存在");
      const locked = await this.db.entityLink.findFirst({
        where: { targetType: "note", targetId: id, relation: { in: ["outcome_plan", "outcome_confirm"] } },
        select: { id: true },
      });
      return locked ? { ...record, outcomeRecord: true } : record;
    }
    const ids = [...links.keys()];
    const term = q?.trim();
    const rows = await this.db.note.findMany({
      where: {
        id: available === "1" ? { notIn: ids } : { in: ids },
        ...(term
          ? { OR: [{ title: { contains: term } }, { tags: { contains: term } }, { body: { contains: term } }] }
          : {}),
      },
      select: { id: true, title: true, tags: true, updatedAt: true, pinned: true, reportKey: true, body: includeBody === "1" && available !== "1" },
      orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }, { id: "desc" }],
    });
    const docs = rows.filter((n) => !areaState(n.tags)).map((n) => ({ ...n, linkId: links.get(n.id) }));
    return { project, docs };
  }

  @Get("areas")
  async areas() {
    const notes = await this.db.note.findMany({
      where: { reportKey: null, OR: [{ tags: { contains: "生活领域" } }, { tags: { contains: "归档领域" } }] },
      orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }, { id: "desc" }],
    });
    const monday = new Date();
    monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
    const week = localDay(monday);
    const areas = notes.filter(n => areaState(n.tags));
    const ids = areas.filter(n => areaState(n.tags) === "active").map(n => n.id);
    const links = ids.length ? await this.db.entityLink.findMany({
      where: {sourceType:"note", sourceId:{in:ids}, targetType:"note", relation:weekPrefix + week},
      orderBy:{id:"desc"}, select:{sourceId:true,targetId:true},
    }) : [];
    const latest = new Map<number,number>();
    for (const link of links) if (!latest.has(link.sourceId)) latest.set(link.sourceId,link.targetId);
    const entries = latest.size ? await this.db.note.findMany({
      where:{id:{in:[...latest.values()]}}, select:{id:true,body:true},
    }) : [];
    const plans = new Map(entries.map(n => [n.id,parseWeek(n.body)]));
    return areas.map(n => {
      const note = latest.get(n.id);
      const plan = note ? plans.get(note) : null;
      return {...n, archived:areaState(n.tags)==="archived", week,
        allocation: note ? {note, ideal:plan?.ideal ?? null, floor:plan?.protectedMinutes ?? null} : null};
    });
  }

  @Post("areas/:id/week")
  planWeek(@Param("id", ParseIntPipe) areaId: number, @Body(new ZodPipe(WeekPlan)) input: z.infer<typeof WeekPlan>) {
    return this.db.$transaction(async tx => {
      const now = new Date();
      now.setDate(now.getDate() - (now.getDay() + 6) % 7);
      const area = await tx.note.findUnique({where:{id:areaId}});
      if (!area || area.reportKey || areaState(area.tags) !== "active" ||
          area.updatedAt.toISOString() !== input.areaVersion || input.monday !== localDay(now))
        throw new ConflictException("领域或周次已变化，请核对本周安排");
      const ref = {sourceType:"note",sourceId:areaId,targetType:"note",relation:weekPrefix + input.monday};
      const previous = await tx.entityLink.findFirst({where:ref,orderBy:{id:"desc"}});
      const prior = previous ? await tx.note.findUnique({where:{id:previous.targetId},select:{updatedAt:true}}) : null;
      if ((previous?.id ?? null) !== input.expected || (prior?.updatedAt.toISOString() ?? null) !== input.expectedNote)
        throw new ConflictException("本周计划已更新，请先核对新版本");
      const note = await tx.note.create({data:{
        title: (input.monday + " · " + area.title + " · 一周投入").slice(0,200),
        body: ["理想投入 " + input.ideal + " 分钟", "保底投入 " + input.protectedMinutes + " 分钟", "", input.reason].join("\n"),
        tags:"领域周计划", inbox:false,
      }});
      await tx.entityLink.create({data:{...ref,targetId:note.id}});
      return {id:note.id};
    });
  }

  @Get("week-projects")
  weekProjects() {
    return this.db.$transaction(tx=>this.loadWeek(tx));
  }

  @Get("week-decisions")
  async decisionHistory(@Query("before") raw?: string) {
    const before = raw === undefined ? undefined : Number(raw);
    if (before !== undefined && (!Number.isSafeInteger(before) || before <= 0 || before > 2147483647))
      throw new BadRequestException("无效的历史记录位置");
    const rows = await this.decisionRows(this.db, decisionKey, before, 31);
    return { items: rows.slice(0,30), next: rows.length > 30 ? rows[29]!.id : null };
  }

  private async decisionRows(tx: Prisma.TransactionClient, prefix:string, before?:number, take?:number) {
    const records = await tx.note.findMany({
      where: { reportKey:{startsWith:prefix}, id: before ? { lt:before } : undefined },
      take,
      select:{id:true,title:true,createdAt:true}, orderBy:{id:"desc"},
    });
    const refs = records.length ? await tx.entityLink.findMany({
      where:{sourceType:"note",sourceId:{in:records.map(n=>n.id)},targetType:"project",relation:"week_decision"},
      select:{sourceId:true,targetId:true},
    }) : [];
    const origins = new Map(refs.map(r=>[r.sourceId,r.targetId]));
    return records.map(n=>({...n,project:origins.get(n.id)??null}));
  }

  @Post("week-decisions")
  saveDecision(@Body(new ZodPipe(Decision)) input: z.infer<typeof Decision>) {
    return this.db.$transaction(async tx => {
      const reportKey = decisionKey + input.monday + "/" + digest(input);
      const prior = await tx.note.findUnique({where:{reportKey},select:{id:true}});
      if (prior) return prior;
      const week = await this.loadWeek(tx);
      const project = week.projects.find(p=>p.id===input.project);
      const latest = week.decisions.find(d=>d.project===input.project);
      if (week.monday!==input.monday || !project || project.revision!==input.revision ||
          (latest?.id ?? null)!==input.previous)
        throw new ConflictException("本周项目、排期、季度承诺或决定已变化，请重新核对");
      const blocked = project.tasks.filter(t=>t.blocked).length;
      if (input.missing>project.tasks.length-blocked) throw new ConflictException("请重新核对估时");
      const body = [
        "本周取舍 · " + input.choice,
        input.reason,
        "周一 " + week.monday + " · " + project.name,
        "当时关联的关键结果 · " + (project.goals.map(g=>g.title).join("、") || "无"),
        ...project.quarters.map(({period,entries})=>period+" · "+(entries.map(e=>
          (e.goalId===null?"原关联已移除":"KR #"+e.goalId)+" · "+e.action+" · 原文 #"+e.id
        ).join("、") || "无季度记录")),
        "可用时间 " + (input.available===null?"未设定":input.available+" 分钟"),
        "调整前已知估时 " + input.minutes + " 分钟 · 未估时 " + input.missing + " 项 · 受阻 " + blocked + " 项",
        "此记录未更改任务或排期。",
      ].join("\n\n");
      const note = await tx.note.create({data:{
        title:week.monday+" · "+input.choice+" · "+project.name,
        tags:"项目取舍", body, reportKey, inbox:false,
      },select:{id:true}});
      await tx.entityLink.create({data:{sourceType:"note",sourceId:note.id,targetType:"project",targetId:project.id,relation:"week_decision"}});
      return note;
    });
  }

  private async loadWeek(tx: Prisma.TransactionClient) {
    const start = new Date();
    start.setDate(start.getDate() - (start.getDay() + 6) % 7);
    const monday = localDay(start);
    start.setDate(start.getDate() + 6);
    const sunday = localDay(start);
    const projects = await tx.project.findMany({
      where: { status: { in: ["active", "idea"] } },
      orderBy: [{name:"asc"}, {id:"asc"}],
      select: {
        id:true, name:true,
        tasks:{
          where:{ doneAt:null, subTasks:{none:{}}, dueDay:{gte:monday,lte:sunday} },
          orderBy:[{dueDay:"asc"},{id:"asc"}],
          select:{
            id:true,title:true,dueDay:true,startMinute:true,endMinute:true,updatedAt:true,
            _count:{select:{incoming:{where:{before:{doneAt:null}}}}},
          },
        },
      },
    });
    const scheduled = projects.filter(p=>p.tasks.length);
    const ids = scheduled.map(p=>p.id);
    const decisions = await this.decisionRows(tx, decisionKey + monday + "/");
    if (!ids.length) return {monday,projects:[],decisions};
    const links = await tx.entityLink.findMany({
      where:{relation:"related",OR:[
        {sourceType:"project",sourceId:{in:ids},targetType:{in:["goal","note"]}},
        {targetType:"project",targetId:{in:ids},sourceType:{in:["goal","note"]}},
      ]},
      select:{sourceType:true,sourceId:true,targetType:true,targetId:true},
    });
    const byProject = new Map(ids.map(id=>[id,{goals:new Set<number>(),areas:new Set<number>()}] as const));
    const goalIds = new Set<number>();
    for (const l of links) {
      const out = l.sourceType === "project";
      const group = byProject.get(out?l.sourceId:l.targetId);
      if (!group) continue;
      const id = out?l.targetId:l.sourceId;
      if ((out?l.targetType:l.sourceType)==="goal") {
        group.goals.add(id);
        goalIds.add(id);
      } else group.areas.add(id);
    }
    const goals = await tx.goal.findMany({
      where:{id:{in:[...goalIds]},stage:"active"},select:{id:true,title:true},
    });
    const activeAreas = await tx.note.findMany({
      where:{tags:{contains:"生活领域"},reportKey:null},select:{id:true,tags:true},
    });
    const areas = new Set(activeAreas.filter(a=>areaState(a.tags)==="active").map(a=>a.id));
    const periods = [...new Set([monday,sunday].map(day =>
      day.slice(0,4)+"-Q"+Math.ceil(Number(day.slice(5,7))/3)
    ))];
    const records = await commitmentIndex(tx, periods);
    const byProjectQuarter = new Map<string, {id:number; goalId:number|null; action:string}[]>();
    for (const item of records) {
      if (item.projectId === null) continue;
      const key = item.projectId+"/"+item.period;
      const entries = byProjectQuarter.get(key) ?? [];
      // Only the fixed prefix carries the decision. A project name can itself contain “结束”.
      const match = /^\d{4}-Q[1-4] · (启动|延续|调整|结束) · /.exec(item.title);
      entries.push({id:item.id, goalId:item.goalId, action:match?.[1] ?? "查看决定"});
      byProjectQuarter.set(key, entries);
    }
    return {monday,decisions,projects:scheduled.map(p=>{
      const group = byProject.get(p.id)!;
      const targets = goals.filter(g=>group.goals.has(g.id)).sort((a,b)=>a.id-b.id);
      const quarters = periods.map(period=>({period,entries:byProjectQuarter.get(p.id+"/"+period) ?? []}));
      const revision = quarters.some(q=>q.entries.length) ? digest([p,targets,quarters]) : digest([p,targets]);
      return {id:p.id,name:p.name,revision,goals:targets,quarters,
        areas:[...group.areas].filter(id=>areas.has(id)),
        tasks:p.tasks.map(({_count,...task})=>({...task,blocked:_count.incoming>0})),
      };
    })};
  }

  @Get("areas/:id")
  async detail(@Param("id", ParseIntPipe) id: number) {
    return this.db.$transaction(async (tx) => {
      const area = await tx.note.findUnique({ where: { id }, select: { tags: true, reportKey: true } });
      if (!area || area.reportKey != null || !areaState(area.tags)) throw new NotFoundException("领域不存在");
      // Direct links can be removed here. Inherited links belong to their project.
      const direct = await tx.entityLink.findMany({
        where: {
          OR: [
            { sourceType: "note", sourceId: id },
            { targetType: "note", targetId: id },
          ],
        },
      });
      const weekLinks = direct.filter(e => e.sourceId === id && e.targetType === "note" && e.relation.startsWith(weekPrefix))
        .sort((a,b)=>b.id-a.id);
      const snapshots = weekLinks.length ? await tx.note.findMany({
        where:{ id:{in:weekLinks.map(l=>l.targetId)} },select:{id:true,body:true,updatedAt:true},
      }) : [];
      const bodies = new Map(snapshots.map(n=>[n.id,n]));
      const weeks = weekLinks.map(l=>{
        return {version:l.id,note:l.targetId,updatedAt:bodies.get(l.targetId)?.updatedAt ?? null,monday:l.relation.slice(weekPrefix.length),
          plan:parseWeek(bodies.get(l.targetId)?.body ?? "")};
      });
      const projects = new Map<number, number>();
      type Origin = { linkId: number | null; via: number[] };
      const goals = new Map<number, Origin>(),
        notes = new Map<number, Origin>();
      for (const edge of direct) {
        if (edge.relation.startsWith(weekPrefix)) continue;
        const out = edge.sourceType === "note" && edge.sourceId === id;
        const type = out ? edge.targetType : edge.sourceType;
        const other = out ? edge.targetId : edge.sourceId;
        if (type === "project") projects.set(other, edge.id);
        if (type === "goal" || type === "note")
          (type === "goal" ? goals : notes).set(other, { linkId: edge.id, via: [] });
      }
      const rows = await tx.project.findMany({
        where: { id: { in: [...projects.keys()] } },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          nextAction: true,
          status: true,
          _count: { select: { tasks: { where: { doneAt: null } } } },
        },
      });
      const ids = rows.map((p) => p.id);
      const inherited = await tx.entityLink.findMany({
        where: {
          OR: [
            { sourceType: "project", sourceId: { in: ids }, targetType: { in: ["note", "goal"] } },
            { targetType: "project", targetId: { in: ids }, sourceType: { in: ["note", "goal"] } },
          ],
        },
      });
      for (const edge of inherited) {
        const out = edge.sourceType === "project";
        const map = (out ? edge.targetType : edge.sourceType) === "goal" ? goals : notes;
        const other = out ? edge.targetId : edge.sourceId;
        const project = out ? edge.sourceId : edge.targetId;
        const ref = map.get(other) ?? { linkId: null, via: [] as number[] };
        if (!ref.via.includes(project)) ref.via.push(project);
        map.set(other, ref);
      }
      const okrs = await tx.goal.findMany({
        where: { id: { in: [...goals.keys()] } },
        orderBy: { createdAt: "desc" },
        select: { id: true, title: true, targetValue: true, progressValue: true, baseline: true, unit: true, stage: true },
      });
      notes.delete(id);
      const docs = await tx.note.findMany({
        where: { id: { in: [...notes.keys()] } },
        orderBy: { updatedAt: "desc" },
        select: { id: true, title: true, tags: true, updatedAt: true },
      });
      // Parse only the two generated header lines. Never send private text in the overview.
      const focusIds = docs
        .filter((n) => n.tags?.split(/[,，]/).some((t) => t.trim() === "专注记录") && !areaState(n.tags))
        .map((n) => n.id);
      const records = await tx.note.findMany({
        where: { id: { in: focusIds } },
        select: { id: true, title: true, body: true },
      });
      const sessions = records
        .flatMap((r) => {
          const parsed=focusHeader(r.body);
          return parsed?[{id:r.id,title:r.title,...parsed,via:notes.get(r.id)!.via}]:[];
        })
        .sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
      return {
        sessions, weeks,
        projects: rows.map(({ _count, ...p }) => ({ ...p, open: _count.tasks, linkId: projects.get(p.id) })),
        goals: okrs.map((g) => ({ ...g, ...goals.get(g.id) })),
        notes: docs.filter((n) => !areaState(n.tags)).map((n) => ({ ...n, ...notes.get(n.id) })),
      };
    });
  }
  // Consume each inbox item once. Keep the full original even when task notes are shorter.
  @Post("organize")
  organize(@Body(new ZodPipe(Organize)) dto: z.infer<typeof Organize>) {
    return this.db.$transaction(async (tx) => {
      const ids = [...new Set(dto.ids)];
      if (dto.projectId && !(await tx.project.findUnique({ where: { id: dto.projectId } })))
        throw new NotFoundException("项目已删除");
      const moved = await tx.note.updateMany({
        where: { id: { in: ids }, inbox: true, reportKey: null },
        data: { inbox: false },
      });
      if (moved.count !== ids.length) throw new ConflictException("收集箱已变化，请刷新后重试");
      const notes = await tx.note.findMany({ where: { id: { in: ids } } });
      const tasks: number[] = [];
      for (const note of notes) {
        const refs = await tx.entityLink.findMany({
          where: {
            OR: [
              { sourceType: "note", sourceId: note.id, targetType: "project" },
              { targetType: "note", targetId: note.id, sourceType: "project" },
            ],
          },
        });
        const projects = refs.map((r) => (r.sourceType === "project" ? r.sourceId : r.targetId));
        const link = { sourceType: "note", sourceId: note.id };
        if (dto.projectId && !projects.includes(dto.projectId))
          await tx.entityLink.create({ data: { ...link, targetType: "project", targetId: dto.projectId } });
        if (dto.action === "task") {
          if (!dto.projectId && projects.length > 1)
            throw new ConflictException("笔记关联多个项目，请先指定任务归属");
          const task = await tx.task.create({
            data: { title: note.title, notes: note.body.slice(0, 2000), projectId: dto.projectId ?? projects[0] },
          });
          await tx.entityLink.create({ data: { ...link, targetType: "task", targetId: task.id } });
          tasks.push(task.id);
        }
      }
      return { count: moved.count, tasks };
    });
  }
  @Post("focus")
  focus(@Body(new ZodPipe(Session)) dto: z.infer<typeof Session>) {
    return this.db.$transaction(async (tx) => {
      const task = await tx.task.findUnique({ where: { id: dto.taskId } });
      if (!task) throw new NotFoundException("任务已删除，请先复制专注笔记");
      const prefix = "开始时间 " + dto.started + "\n";
      const saved = await tx.entityLink.findMany({
        where: { sourceType: "note", targetType: "task", targetId: task.id },
        select: { sourceId: true },
      });
      const body =
        prefix +
        "专注时长 " +
        Math.floor(dto.seconds / 60) +
        " 分 " +
        (dto.seconds % 60) +
        " 秒" +
        (dto.notes ? "\n\n" + dto.notes : "") +
        (dto.next ? "\n\n下一步\n" + dto.next : "");
      const evidence = dto.evidence;
      const focusPayload = createHash("sha256")
        .update(JSON.stringify([dto.seconds, dto.notes, dto.next, dto.complete, evidence?.kind]))
        .digest("hex");
      // Old notes have no immutable session metadata. Only match a complete header and a tag token.
      const candidates = await tx.note.findMany({
        where: {
          id: { in: saved.map(l => l.sourceId) },
          OR: [
            { focusStarted: dto.started },
            { focusStarted: null, body: { startsWith: prefix }, tags: { contains: "专注记录" } },
          ],
        },
      });
      const previous = candidates.find(n => n.focusStarted === dto.started) ??
        candidates.find(n => n.tags?.split(/[,，]/).some(tag => tag.trim() === "专注记录"));
      if (previous) {
        const prior = await tx.entityLink.findFirst({
          where: { sourceType: "goal", targetType: "note", targetId: previous.id, relation: { startsWith: "outcome_" } },
        });
        const changed = previous.focusPayload !== null
          ? previous.focusPayload !== focusPayload
          : previous.body !== body || (dto.complete && !task.doneAt);
        if (changed || prior?.sourceId !== evidence?.goal || (prior && prior.relation !== "outcome_" + evidence?.kind))
          throw new ConflictException("本次专注已保存，提交内容有变化，请先复制草稿并核对已存笔记");
        return previous;
      }
      if (evidence) {
        const goal = await tx.goal.findUnique({ where: { id: evidence.goal } });
        if (!task.projectId || !dto.notes.trim() || goal?.stage !== "active" || !await isOutcome(tx, goal.id) ||
          !await tx.entityLink.findFirst({ where: { relation: "related", OR: [
            { sourceType: "project", sourceId: task.projectId, targetType: "goal", targetId: goal.id },
            { targetType: "project", targetId: task.projectId, sourceType: "goal", sourceId: goal.id },
          ] } }))
          throw new ConflictException("请填写专注笔记并核对项目与目标，或改为仅保存专注记录");
      }
      const note = await tx.note.create({
        data: { title: ("专注 · " + task.title).slice(0, 200), body, tags: "专注记录", inbox: false, focusStarted: dto.started, focusPayload },
      });
      const source = { sourceType: "note", sourceId: note.id };
      await tx.entityLink.create({ data: { ...source, targetType: "task", targetId: task.id } });
      if (task.projectId)
        await tx.entityLink.create({ data: { ...source, targetType: "project", targetId: task.projectId } });
      if (evidence)
        await tx.entityLink.create({ data: {
          sourceType: "goal", sourceId: evidence.goal, targetType: "note", targetId: note.id,
          relation: "outcome_" + evidence.kind,
        } });
      if (dto.complete && !task.doneAt) {
        await assertCanComplete(tx,[task.id]);
        await tx.task.update({ where: { id: task.id }, data: { doneAt: new Date() } });
      }
      return note;
    });
  }
}
