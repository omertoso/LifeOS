import { useBreakpoint } from "../../hooks/useBreakpoint";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Panel } from "../ui";
import { label, type WorkData } from "../../pages/workData";

type Point = { key: string; name: string; to: string; detail: string; depth: number; parents: string[] };
export function StrategyGraph({ d, ids }: { d: WorkData; ids: number[] }) {
  const nodes: Point[] = [];
  for (const g of d.goals.filter((g) => ids.includes(g.id))) {
    const parent = g.objective || "独立目标";
    if (!nodes.some((n) => n.key === "o" + parent))
      nodes.push({
        name: parent,
        key: "o" + parent,
        depth: 0,
        parents: [],
        to: "/annual",
        detail: "年度方向",
      });
    nodes.push({
      key: "g" + g.id,
      name: g.title,
      to: "/goals?focus=" + g.id,
      detail: g.progressValue + " / " + g.targetValue + " " + (g.unit ?? ""),
      depth: 1,
      parents: ["o" + parent],
    });
  }
  for (const p of d.projects) {
    const parents = d.links
      .filter((l) => l.project === p.id && ids.includes(l.goal))
      .map((l) => "g" + l.goal);
    if (!parents.length) continue;
    nodes.push({
      name: p.name,
      to: "/projects/" + p.id,
      key: "p" + p.id,
      parents,
      depth: 2,
      detail: p.progress + "% · " + p.taskOpen + " 待办",
    });
    for (const t of d.actions.filter((t) => t.projectId === p.id))
      nodes.push({
        name: t.title,
        key: "t" + t.id,
        to: "/tasks?focusTask=" + t.id,
        parents: ["p" + p.id],
        depth: 3,
        detail: t.blocked ? "受阻" : (t.dueDay ?? "待排期"),
      });
  }
  return <MapView nodes={nodes} title="战略关系图" />;
}
export function SkillGraph({
  d,
  skills,
}: {
  d: WorkData;
  skills: { id: number; title: string; active: boolean }[];
}) {
  const active = skills.filter((s) => s.active);
  const profiles = new Map(
    active.map((s) => [s.id, d.events.find((n) => n.kind === "能力" && Number(label(n, "技能")) === s.id)]),
  );
  const parent = (id: number) => {
    const p = profiles.get(id);
    return p ? Number(label(p, "前置")) : 0;
  };
  const nodes = active.map((s) => {
    const profile = profiles.get(s.id);
    const seen = new Set([s.id]);
    let id = parent(s.id);
    while (profiles.has(id) && !seen.has(id)) {
      seen.add(id);
      id = parent(id);
    }
    return {
      name: s.title,
      key: "s" + s.id,
      to: "#skill-" + s.id,
      depth: seen.size - 1,
      parents: profiles.has(parent(s.id)) ? ["s" + parent(s.id)] : [],
      detail: seen.has(id)
        ? "请核对依赖"
        : profile
          ? label(profile, "当前等级") + " → " + label(profile, "期望等级")
          : "待自评",
    };
  });
  return <MapView nodes={nodes} title="能力依赖图" />;
}
function MapView({ nodes, title }: { nodes: Point[]; title: string }) {
  const vertical = !useBreakpoint().up("sm");
  const [scale, zoom] = useState(1);
  const root = useRef<HTMLDivElement>(null);
  const [open, show] = useState(false);
  if (!nodes.length) return null;
  const lengths: number[] = [];
  const items = nodes.map((n) => {
    const y = lengths[n.depth] ?? 0;
    lengths[n.depth] = y + 1;
    return { ...n, x: (vertical ? y : n.depth) * 228 + 12, y: (vertical ? n.depth : y) * 92 + 12 };
  });
  const positions = new Map(items.map((n) => [n.key, n]));
  const max = lengths.reduce((m, n) => Math.max(m, n), 1);
  const width = (vertical ? max : lengths.length) * 228,
    height = (vertical ? lengths.length : max) * 92;
  return (
    <Panel
      title={title}
      count={nodes.length + " 项"}
      extra={
        <Button aria-expanded={open} onClick={() => show(!open)}>
          {open ? "收起关系图" : "展开关系图"}
        </Button>
      }
    >
      {open && (
        <div className="studio-body">
          <div className="desk-tools">
            <Button aria-label="缩小" onClick={() => zoom(Math.max(0.35, scale - 0.15))}>
              −
            </Button>
            <Button onClick={() => zoom(1)}>{Math.round(scale * 100)}%</Button>
            <Button aria-label="放大" onClick={() => zoom(Math.min(2, scale + 0.15))}>
              ＋
            </Button>
            <Button
              onClick={() => zoom(Math.max(0.2, Math.min(1, (root.current?.clientWidth ?? width) / width)))}
            >
              适应宽度
            </Button>
          </div>
          <div
            ref={root}
            className="relations"
            tabIndex={0}
            role="region"
            aria-label={title}
            onPointerDown={(e) => {
              if (e.pointerType === "mouse" && e.button === 0 && !(e.target as HTMLElement).closest("a"))
                e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId) && e.pointerType === "mouse")
                e.currentTarget.scrollBy(-e.movementX, -e.movementY);
            }}
          >
            <div style={{ width: width * scale, height: height * scale, overflow: "hidden" }}>
              <div
                style={{
                  width,
                  height,
                  position: "relative",
                  transform: "scale(" + scale + ")",
                  transformOrigin: "top left",
                }}
              >
                <svg aria-hidden width={width} height={height}>
                  {items.flatMap((n) =>
                    n.parents.map((parent) => {
                      const p = positions.get(parent);
                      if (!p) return null;
                      return (
                        <path
                          key={n.key + ":" + parent}
                          fill="none"
                          stroke="var(--text-3)"
                          strokeWidth="1.2"
                          d={
                            vertical
                              ? `M${p.x + 98},${p.y + 64} C${p.x + 98},${p.y + 80} ${n.x + 98},${n.y - 16} ${n.x + 98},${n.y}`
                              : `M${p.x + 196},${p.y + 32} C${p.x + 226},${p.y + 32} ${n.x - 30},${n.y + 32} ${n.x},${n.y + 32}`
                          }
                        />
                      );
                    }),
                  )}
                </svg>
                {items.map((n) => (
                  <Link
                    key={n.key}
                    to={n.to}
                    data-depth={n.depth}
                    title={n.name}
                    style={{ top: n.y, left: n.x }}
                    onClick={(e) => {
                      if (n.to.startsWith("#")) {
                        e.preventDefault();
                        const node = document.getElementById(n.to.slice(1)) as HTMLDetailsElement | null;
                        if (node) {
                          node.open = true;
                          node.scrollIntoView({ block: "center" });
                          node.querySelector("summary")?.focus();
                        }
                      }
                    }}
                  >
                    <b>{n.name}</b>
                    <small>{n.detail}</small>
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </Panel>
  );
}
