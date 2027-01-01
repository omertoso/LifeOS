import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowUpRight, Bookmark, Check, CirclePlus, RefreshCw, Newspaper, Github } from "lucide-react";
import dayjs from "dayjs";
import { api } from "../lib/api";
import { usePersistedState } from "./project/useTaskMutations";
import { useFeedback } from "./ui/overlays";
import { upcoming, useHolidays } from "./Holidays";
import "../styles/discovery.css";

const channels = { daily: "今日", weekly: "本周", monthly: "本月", hn: "Hacker News", show: "Show HN", dev: "DEV" };
type Feed = keyof typeof channels;
type Item = { title: string; url: string; summary: string; tag: string; score: string; discussion?: string };
type Page = { at: number; stale: boolean; items: Item[] };
const github: Feed[] = ["daily", "weekly", "monthly"];
const news: Feed[] = ["hn", "show", "dev"];
const defaults: Feed[] = ["daily", "hn"];
const useSources = () => usePersistedState<Feed[]>("lifeos.discovery.channels", defaults);
function useFeed(key: Feed, enabled = true) {
  return useQuery({
    queryKey: ["discovery", key],
    queryFn: () => api.get<Page>("/discovery/feed/" + key),
    staleTime: 3600000,
    refetchInterval: 3600000,
    retry: false,
    enabled,
  });
}

export function TodayBrief({ today }: { today: string }) {
  const [sources] = useSources();
  const holidays = useHolidays(today, dayjs(today).add(60, "day").format("YYYY-MM-DD"));
  const holiday = upcoming(holidays.list, today);
  const item = holidays.byDay.get(today);
  return (
    <div className="disc-brief">
      {((item && !item.isOffDay) || holiday) && (
        <Link to={"/calendar?date=" + (item ? today : holiday?.date)}>
          <b>日历</b>
          {item && !item.isOffDay ? item.name + " · 今天补班" : holiday?.label}
        </Link>
      )}
      {sources.map((source) => (
        <Headline key={source} source={source} />
      ))}
      {!sources.length && <Link to="/reading?feed=daily">订阅开源与技术精选 ↗</Link>}
    </div>
  );
}
function Headline({ source }: { source: Feed }) {
  const { data } = useFeed(source);
  return (
    <Link to={"/reading?feed=" + source}>
      <b>{github.includes(source) ? "GitHub · " + channels[source] : channels[source]}</b>
      <span>{data?.items[0]?.title ?? "查看精选"} ↗</span>
    </Link>
  );
}

export function ReadingNav({ feed }: { feed?: string | null }) {
  return (
    <nav aria-label="阅读频道" className="disc-nav">
      <Link aria-current={!feed ? "page" : undefined} to="/reading">
        阅读库
      </Link>
      <Link aria-current={github.includes(feed as Feed) ? "page" : undefined} to="/reading?feed=daily">
        <Github />
        开源热榜
      </Link>
      <Link aria-current={news.includes(feed as Feed) ? "page" : undefined} to="/reading?feed=hn">
        <Newspaper />
        技术资讯
      </Link>
    </nav>
  );
}

export function Discovery({ feed }: { feed: string }) {
  const key = Object.hasOwn(channels, feed) ? (feed as Feed) : "daily";
  const repos = github.includes(key);
  const [sources, setSources] = useSources();
  const [filter, setFilter] = useState("");
  const [lang, setLang] = useState("");
  const [hidden, hide] = usePersistedState<string[]>("lifeos.discovery.hidden", []);
  const [saved, markSaved] = useState<Record<string, number>>({});
  const [tasks, markTasks] = useState<Record<string, number>>({});
  const { message } = useFeedback();
  const qc = useQueryClient();
  const query = useFeed(key);
  const refresh = useMutation({
    mutationFn: () => api.get<Page>("/discovery/feed/" + key + "?refresh=1"),
    onSuccess: (data) => qc.setQueryData(["discovery", key], data),
    onError: () => void message.error("更新失败，请稍后重试"),
  });
  const save = useMutation({
    mutationFn: (item: Item) => api.post<{ id: number }>("/discovery/save", item),
    onSuccess: ({ id }, item) => {
      markSaved((v) => ({ ...v, [item.url]: id }));
      void qc.invalidateQueries({ queryKey: ["reading"] });
      void message.success("已存入阅读库");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const task = useMutation({
    mutationFn: (item: Item) =>
      api.post<{ id: number }>("/tasks", {
        title: ((repos ? "研究 · " : "阅读 · ") + item.title).slice(0, 200),
        notes: [item.url, item.summary].join("\n").slice(0, 2000),
      }),
    onSuccess: ({ id }, item) => {
      markTasks((v) => ({ ...v, [item.url]: id }));
      void qc.invalidateQueries({ queryKey: ["tasks"] });
      void qc.invalidateQueries({ queryKey: ["overview"] });
      void message.success("任务已创建");
    },
    onError: (e: Error) => void message.error(e.message),
  });
  const following = sources.includes(key);
  const data = query.data;
  const all = data?.items ?? [];
  const rows = all
    .map((item, i) => ({ ...item, rank: i + 1 }))
    .filter(
      (r) =>
        !hidden.includes(r.url) &&
        (!lang || r.tag === lang) &&
        [r.title, r.summary, r.tag].join(" ").toLowerCase().includes(filter.trim().toLowerCase()),
    );
  return (
    <>
      <ReadingNav feed={key} />
      <section className="panel disc-list">
        <div className="disc-heading">
          <div>
            <div className="page-eyebrow">{repos ? "GITHUB TRENDING" : "TECH DIGEST"}</div>
            <h1>{repos ? "开源热榜" : "技术资讯"}</h1>
          </div>
          <button
            className="disc-follow"
            aria-pressed={following}
            onClick={() => setSources(following ? sources.filter((s) => s !== key) : [...sources, key])}
          >
            {following ? (
              <>
                <Check />
                已订阅到今日
              </>
            ) : (
              <>＋ 订阅到今日</>
            )}
          </button>
        </div>
        <div className="disc-tools">
          {(repos ? github : news).map((k) => (
            <Link key={k} aria-current={key === k ? "page" : undefined} to={"/reading?feed=" + k}>
              {channels[k]}
            </Link>
          ))}
          <div className="disc-search">
            {repos && (
              <select value={lang} onChange={(e) => setLang(e.target.value)} aria-label="按编程语言筛选">
                <option value="">全部语言</option>
                {Array.from(new Set(all.map((r) => r.tag))).map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            )}
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={repos ? "搜索项目或关键词" : "搜索文章或关键词"}
              aria-label="搜索精选"
            />
          </div>
        </div>
        <div className="disc-status">
          <span>
            {data
              ? rows.length +
                " 条 · " +
                dayjs(data.at).format("M月D日 HH:mm") +
                " 更新" +
                (data.stale ? " · 来源暂不可用，显示缓存" : "")
              : "每小时更新"}
            {repos ? " · ★ 为当期新增" : ""}
          </span>
          {hidden.length > 0 && <button onClick={() => hide([])}>恢复已隐藏</button>}
          <button onClick={() => refresh.mutate()} disabled={refresh.isPending || query.isFetching}>
            <RefreshCw className={refresh.isPending ? "animate-spin" : ""} />
            刷新
          </button>
        </div>
        {!rows.length && (
          <div className="disc-empty">
            {query.isLoading
              ? "正在获取最新内容…"
              : query.isError
                ? "来源暂时不可用，请稍后刷新"
                : "没有符合条件的条目"}
          </div>
        )}
        {rows.map((item) => (
          <article key={item.url} className="disc-item">
            <span className="disc-rank">{String(item.rank).padStart(2, "0")}</span>
            <div>
              <a className="disc-title" href={item.url} target="_blank" rel="noreferrer">
                {item.title} <ArrowUpRight />
              </a>
              {item.summary && <p>{item.summary}</p>}
              <div className="disc-meta">
                <span>{item.tag}</span>
                {item.discussion ? (
                  <a target="_blank" rel="noreferrer" href={item.discussion}>
                    {item.score} ↗
                  </a>
                ) : (
                  <b>{item.score}</b>
                )}
              </div>
            </div>
            <div className="disc-actions">
              {saved[item.url] ? (
                <Link to={"/reading?article=" + saved[item.url]}>已收藏 ↗</Link>
              ) : (
                <button disabled={save.isPending} onClick={() => save.mutate(item)}>
                  <Bookmark />
                  存入阅读库
                </button>
              )}
              {tasks[item.url] ? (
                <Link to={"/tasks?focusTask=" + tasks[item.url]}>查看任务 ↗</Link>
              ) : (
                <button disabled={task.isPending} onClick={() => task.mutate(item)}>
                  <CirclePlus />
                  转任务
                </button>
              )}
              <button onClick={() => hide([...hidden, item.url])}>忽略</button>
            </div>
          </article>
        ))}
      </section>
    </>
  );
}
