import { createPortal } from "react-dom";
import { lazy, Suspense, useState, useEffect } from "react";
import { useLocation, Link } from "react-router-dom";
import { PanelsTopLeft, X } from "lucide-react";
import { readLocal, writeLocal } from "../../lib/local";
const Peek = lazy(() => import("./WorkspacePeek"));
type Tab = { url: string; title: string };
const safe = (url: string) => /^\/(?![\/\\])/.test(url);
export function WorkspaceBar({ title }: { title: string }) {
  const location = useLocation(),
    url = location.pathname + location.search;
  const [ready, mount] = useState(false);
  useEffect(() => mount(true), []);
  const [tabs, set] = useState(() => readLocal<Tab[]>("tabs.v1", []).filter((t) => safe(t.url)));
  const [last] = useState(() => readLocal<Tab | null>("last.v1", null));
  const [open, show] = useState(false),
    [quiet, toggle] = useState(false);
  useEffect(() => {
    if (url !== "/" && safe(url)) writeLocal("last.v1", { url, title });
  }, [url, title]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || document.querySelector("[role=dialog]")) return;
      if (e.key === "Escape") {
        toggle(false);
        return;
      }
      if (e.key === "@" && !(e.target as HTMLElement)?.closest("input,textarea,select,[contenteditable]")) {
        e.preventDefault();
        show(true);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    document.body.classList.toggle("quiet-work", quiet);
    return () => document.body.classList.remove("quiet-work");
  }, [quiet]);
  function save(next: Tab[]) {
    set(next);
    writeLocal("tabs.v1", next);
  }
  return (
    <>
      <button
        className="desk-launch"
        aria-label="工作现场"
        title="工作现场与关联 (@)"
        onClick={() => show(true)}
      >
        <PanelsTopLeft size={16} />
      </button>
      {quiet && (
        <button className="exit-quiet" onClick={() => toggle(false)}>
          退出专注
        </button>
      )}
      {ready &&
        tabs.length > 0 &&
        document.getElementById("tab-strip") &&
        createPortal(
          <nav className="work-tabs" aria-label="工作页签">
            {tabs.map((t) => (
              <span key={t.url}>
                <Link aria-current={url === t.url ? "page" : undefined} to={t.url}>
                  {t.title}
                </Link>
                <button
                  aria-label={"关闭页签 " + t.title}
                  onClick={() => save(tabs.filter((v) => v.url !== t.url))}
                >
                  <X size={14} />
                </button>
              </span>
            ))}
          </nav>,
          document.getElementById("tab-strip")!,
        )}
      {open && (
        <Suspense fallback={null}>
          <Peek
            close={() => show(false)}
            focus={() => {
              toggle(!quiet);
              show(false);
            }}
            pin={(name) => {
              const note=document.querySelector<HTMLTextAreaElement>("[data-work-note]")?.dataset.workNote;
              const target=note?"/notes?note="+note:url;
              save([...tabs.filter((t) => t.url !== target), { url:target, title: name || title }]);
              show(false);
            }}
            title={title}
            last={last && safe(last.url) && last.url !== url ? last : null}
          />
        </Suspense>
      )}
    </>
  );
}
