import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { App, Input, Modal, Select, Switch } from "antd";
import { SoundOutlined, CheckOutlined, BookOutlined, HighlightOutlined, SyncOutlined } from "@ant-design/icons";
import { Button, Chip, EmptyState, Loading, Panel, Segmented } from "../components/ui";
import { PageHead } from "../components/layout/PageHead";
import { usePersistedState } from "../components/project/useTaskMutations";
import { api } from "../lib/api";
import "../styles/reading.css";

type Plan = { url: string; hour: number; enabled: boolean; lastError?: string | null };
type Word = { id: number; word: string; note: string; context: string; nextReview: string; level: number };
type Summary = { id: number; day: string | null; title: string; source: string; readAt: string | null };
type Highlight = { id: number; paragraph: number; note: string };
type Article = Summary & { body: string; bookmark: number; highlights: Highlight[]; url: string | null };
type Library = { today: string; plan: Plan | null; articles: Summary[]; words: Word[] };
type Draft = { note: string; id?: number } & (
  { kind: "word"; word: string; context: string } |
  { kind: "highlight"; paragraph: number; articleId: number; context: string }
);

function Speak({ text }: { text: string }) {
  if (!("speechSynthesis" in window)) return null;
  return <Button variant="icon" ariaLabel="听发音" title="听发音" icon={<SoundOutlined />} onClick={() => {
    speechSynthesis.cancel();
    const voice = new SpeechSynthesisUtterance(text);
    voice.lang = "en-US";
    speechSynthesis.speak(voice);
  }} />;
}

function Reader({ article, words, edit, update }: {
  article: Article;
  words: Word[];
  edit: (draft: Draft) => void;
  update: (data: { read?: boolean; bookmark?: number }) => void;
}) {
  const [size, setSize] = usePersistedState("lifeos.reading.size", 20);
  const known = new Map(words.map(w => [w.word, w]));
  const marks = new Map(article.highlights.map(h => [h.paragraph, h]));
  const paragraphs = article.body.split("\n");
  const count = article.body.match(/[a-z]+(?:['’-][a-z]+)*/gi)?.length ?? 0;
  return (
    <article className="panel reader">
      <header className="reader-meta">
        <span>{article.source}</span>
        <span>{article.day && article.day + " · "}{count} 词 · 约 {Math.max(1, Math.ceil(count / 150))} 分钟</span>
        {article.url && /^https?:\/\//i.test(article.url) && <a href={article.url} target="_blank" rel="noopener noreferrer">原文 ↗</a>}
      </header>
      <h2 lang="en">{article.title}</h2>
      <div className="reader-tools">
        <Button size="sm" ariaLabel="减小字号" disabled={size <= 16} onClick={() => setSize(size - 2)}>A−</Button>
        <Button size="sm" ariaLabel="增大字号" disabled={size >= 30} onClick={() => setSize(size + 2)}>A＋</Button>
        <Button size="sm" icon={<BookOutlined />} onClick={() => document.getElementById("para-" + article.bookmark)?.scrollIntoView({ block: "center" })}>
          书签 · 第 {article.bookmark + 1} 段
        </Button>
        <Button size="sm" icon={<CheckOutlined />} onClick={() => update({ read: !article.readAt })}>
          {article.readAt ? "已读 · 撤销" : "标为已读"}
        </Button>
      </div>
      <p className="reader-hint">点单词记生词，点段落旁的笔标记整段并写批注。</p>
      {paragraphs.map((text, index) => {
        const mark = marks.get(index);
        let cursor = 0;
        const annotate = () => edit({ kind: "highlight", id: mark?.id, articleId: article.id, paragraph: index, context: text, note: mark?.note ?? "" });
        return (
          <section id={"para-" + index} key={index} className={"reader-para" + (mark ? " marked" : "")}>
            <div className="reader-margin">
              <Button variant="icon" ariaLabel={"书签移到第 " + (index + 1) + " 段"} title="读到这里" aria-pressed={article.bookmark === index}
                onClick={() => update({ bookmark: index })} icon={<BookOutlined />} />
              <Button variant="icon" ariaLabel={"批注第 " + (index + 1) + " 段"} title="高亮与批注" aria-pressed={!!mark}
                onClick={annotate} icon={<HighlightOutlined />} />
            </div>
            <p lang="en" style={{ fontSize: size }}>
              {text.split(/([a-z]+(?:['’-][a-z]+)*)/gi).map((token, i) => {
                const position = cursor;
                cursor += token.length;
                if (i % 2 === 0 || token.length > 100) return token;
                const word = token.toLowerCase();
                const saved = known.get(word);
                return <button key={i} type="button" className={"reader-token" + (saved ? " saved" : "")}
                  title={saved?.note || "加入生词本"} onClick={() => {
                    if (window.getSelection()?.toString()) return;
                    const before = text.slice(0, position).split(/(?<=[.!?])\s+/).pop() ?? "";
                    const after = text.slice(position).split(/(?<=[.!?])\s+/)[0] ?? token;
                    const context = before.slice(-400) + after.slice(0, 600);
                    edit({ kind: "word", word, id: saved?.id, note: saved?.note ?? "", context });
                  }}>{token}</button>;
              })}
            </p>
            {mark?.note && <button className="reader-note" onClick={annotate}>{mark.note}</button>}
          </section>
        );
      })}
      <div className="reader-tools">
        {article.readAt ? <Chip tone="green">已读完</Chip> :
          <Button variant="primary" icon={<CheckOutlined />} onClick={() => update({ read: true })}>读完这篇</Button>}
        <span className="reader-hint">{marks.size} 处段落标记</span>
      </div>
    </article>
  );
}

function Review({ due, submit, pending }: { due: Word[]; submit: (id: number, remembered: boolean) => void; pending: boolean }) {
  const [revealed, setRevealed] = useState(false);
  const [last, setLast] = useState<number>();
  const card = due.find(w => w.id !== last) ?? due[0];
  if (!card) return <section className="panel"><EmptyState code="ALL CLEAR">今天没有待复习的词。阅读时点单词就能加入生词本。</EmptyState></section>;
  const answer = (remembered: boolean) => {
    setLast(card.id);
    setRevealed(false);
    submit(card.id, remembered);
  };
  return (
    <section className="panel review-card">
      <div className="page-eyebrow">RECALL · 还有 {due.length} 词</div>
      <h2>{card.word} <Speak text={card.word} /></h2>
      <p lang="en">{card.context}</p>
      {revealed ? <>
        <strong>{card.note || "这个词还没有释义，可在生词本补充。"}</strong>
        <div className="reader-tools">
          <Button disabled={pending} onClick={() => answer(false)}>再练一次</Button>
          <Button disabled={pending} variant="primary" icon={<CheckOutlined />} onClick={() => answer(true)}>记住了</Button>
        </div>
      </> : <Button disabled={pending} onClick={() => setRevealed(true)}>显示释义</Button>}
      <small>记住后依次间隔 1、3、7、14、30 天复习。忘记的词今天再练。</small>
    </section>
  );
}

export function ReadingPage() {
  const qc = useQueryClient();
  const { message } = App.useApp();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<"read" | "words" | "review">(params.has("review") ? "review" : "read");
  const [selected, setSelected] = useState<number>();
  const [draft, setDraft] = useState<Draft>();
  const [planDraft, setPlanDraft] = useState<Plan>();
  const [search, setSearch] = useState("");
  const library = useQuery({ queryKey: ["reading"], queryFn: () => api.get<Library>("/reading"), refetchInterval: 60_000 });
  const { plan, words = [], articles = [], today = "" } = library.data ?? {};
  const id = articles.find(item => item.id === selected)?.id ?? articles[0]?.id;
  const article = useQuery({
    queryKey: ["reading", "article", id], queryFn: () => api.get<Article>("/reading/articles/" + id), enabled: !!id && tab === "read",
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["reading"] });
  const fail = (error: Error) => void message.error(error.message);
  const savePlan = useMutation({
    mutationFn: (values: Plan) => api.put("/reading/plan", { url: values.url, hour: values.hour, enabled: values.enabled }),
    onSuccess: () => { setPlanDraft(undefined); void message.success("计划已保存"); return refresh(); }, onError: fail,
  });
  const deliver = useMutation({
    mutationFn: (sample: boolean) => sample ? api.post<Summary>("/reading/sample") : api.post<{ id?: number }>("/reading/sync"),
    onSuccess: result => { setSelected(result?.id); setTab("read"); },
    onSettled: refresh, onError: fail,
  });
  const progress = useMutation({
    mutationFn: (body: { read?: boolean; bookmark?: number }) => api.patch("/reading/articles/" + id, body),
    onSuccess: refresh, onError: fail,
  });
  const saveNote = useMutation({
    mutationFn: (remove: boolean) => {
      if (!draft) throw new Error("没有选中的内容");
      if (remove) return api.del("/reading/" + (draft.kind === "word" ? "words/" : "highlights/") + draft.id);
      if (draft.kind === "word") return api.put("/reading/words", { word: draft.word, context: draft.context, note: draft.note });
      return api.put("/reading/articles/" + draft.articleId + "/highlight", { paragraph: draft.paragraph, note: draft.note });
    },
    onSuccess: () => { setDraft(undefined); return refresh(); }, onError: fail,
  });
  const review = useMutation({
    mutationFn: ({ id, remembered }: { id: number; remembered: boolean }) => api.post("/reading/words/" + id + "/review", { remembered }),
    onSuccess: refresh, onError: fail,
  });

  if (library.isLoading) return <Loading label="读取英语计划…" />;
  if (!library.data) return <div role="alert">读取失败 <Button onClick={() => void library.refetch()}>重试</Button></div>;
  const due = words.filter(w => w.nextReview <= today);
  const current = articles.find(item => item.day === today);
  const configure = () => setPlanDraft(plan ?? { url: "", hour: 8, enabled: true });
  const filtered = words.filter(w => (w.word + " " + w.note).toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div>
      <PageHead eyebrow="DAILY READING" title="英语阅读" desc={plan?.enabled ? "每天 " + plan.hour + ":00 推送到「今日」 · " + (current ? "今日已送达" : "今日待送达") :
        plan ? "自动推送已暂停" : "每天读一篇，在原句里记单词"}
        actions={<>
          {plan && !current && <Button icon={<SyncOutlined spin={deliver.isPending} />} disabled={deliver.isPending} onClick={() => deliver.mutate(false)}>立即获取</Button>}
          <Button variant="primary" icon={plan ? <BookOutlined /> : undefined} onClick={configure}>{plan ? "阅读计划" : "订阅 RSS"}</Button>
        </>} />
      {plan?.lastError && <p role="alert" className="reader-alert">{plan.lastError}</p>}
      <div className="filter-bar">
        <Segmented value={tab} onChange={value => { setTab(value); if (params.has("review")) setParams({}, { replace: true }); }} options={[
          { value: "read", label: "文章" }, { value: "words", label: "生词本 " + words.length }, { value: "review", label: "复习 " + due.length },
        ]} />
      </div>
      <div className="reading-layout">
        {tab === "read" && (article.data ? <Reader article={article.data} words={words} edit={setDraft} update={body => progress.mutate(body)} /> :
          id ? article.isError ? <Button onClick={() => void article.refetch()}>读取失败，重试</Button> : <Loading label="读取正文…" /> :
          <article className="panel reader reader-start">
            <div className="page-eyebrow">STARTER · 试读</div>
            <h2 lang="en">The Library at the Last Stop</h2>
            <p lang="en">At the last stop on the number six bus, a tiny library opens every morning at seven. There is no librarian.</p>
            <Button icon={<BookOutlined />} disabled={deliver.isPending} onClick={() => deliver.mutate(true)}>开始试读</Button>
          </article>)}
        {tab === "review" && <Review due={due} submit={(id, remembered) => review.mutate({ id, remembered })} pending={review.isPending} />}
        {tab === "words" && <Panel title="生词本" count={words.length} bodyClassName="panel-body-pad">
          <Input allowClear placeholder="搜索单词或释义" value={search} onChange={event => setSearch(event.target.value)} />
          {!filtered.length && <EmptyState>没有匹配的单词。阅读时点单词即可收藏。</EmptyState>}
          {filtered.map(w => <div key={w.id} className="vocab-row">
            <b>{w.word}</b><Speak text={w.word} /><span>{w.note || "待补充释义"}</span>
            <small>{w.nextReview <= today ? "今天复习" : w.nextReview + " 复习"}</small>
            <Button size="sm" onClick={() => setDraft({ ...w, kind: "word" })}>编辑</Button>
          </div>)}
        </Panel>}
        <aside className="col">
          <Panel title="阅读记录" count={articles.filter(a => a.readAt).length + " / " + articles.length}>
            {articles.length ? <div className="reader-archive">{articles.map(item =>
              <button type="button" key={item.id} aria-current={tab === "read" && id === item.id} onClick={() => {
                setSelected(item.id); setTab("read"); window.scrollTo({ top: 0 });
              }}>
                <small>{item.day === today ? "今天" : item.day ?? "试读"} · {item.readAt ? "已读" : "未读"}</small>
                <b>{item.title}</b>
              </button>)}</div> : <div className="panel-body-pad reader-hint">试读或订阅后，文章会保存在这里。</div>}
          </Panel>
          <Panel title="每日计划" bodyClassName="panel-body-pad" more="设置" onMore={configure}>
            <div className="reader-hint">{plan ? (plan.enabled ? "每天 " + plan.hour + ":00" : "已暂停") + " · " + new URL(plan.url).hostname :
              "添加一个英文 RSS 或 Atom 订阅地址。每天选取一篇尚未推送过的文章。"}</div>
          </Panel>
        </aside>
      </div>

      <Modal title="每日英语阅读计划" open={!!planDraft} onCancel={() => setPlanDraft(undefined)}
        okText="保存计划" cancelText="取消" confirmLoading={savePlan.isPending} okButtonProps={{ disabled: !planDraft?.url.trim() }}
        onOk={() => planDraft && savePlan.mutate(planDraft)}>
        {planDraft && <div className="reader-form">
          <label>RSS / Atom 订阅地址
            <Input value={planDraft.url} placeholder="https://example.org/feed.xml" onChange={e => setPlanDraft({ ...planDraft, url: e.target.value })} />
          </label>
          <div><Button size="sm" onClick={() => setPlanDraft({ ...planDraft, url: "https://www.nasa.gov/feed/" })}>填入 NASA 英文订阅源</Button></div>
          <div className="reader-tools">
            <Switch checked={planDraft.enabled} onChange={enabled => setPlanDraft({ ...planDraft, enabled })} aria-label="自动推送" />每天
            <Select value={planDraft.hour} aria-label="推送时间" style={{ width: 110 }} onChange={hour => setPlanDraft({ ...planDraft, hour })}
              options={Array.from({ length: 24 }, (_, value) => ({ value, label: String(value).padStart(2, "0") + ":00" }))} />
            推送到「今日」
          </div>
          <p className="reader-hint">按服务端本地时间，每天最多一篇。错过时间会在当天补发。只读取公开 HTTPS 订阅源，正文长度取决于订阅源提供的内容。</p>
        </div>}
      </Modal>
      <Modal title={draft?.kind === "word" ? <>{draft.word} <Speak text={draft.word} /></> : "段落高亮与批注"}
        open={!!draft} onCancel={() => setDraft(undefined)} footer={null}>
        {draft && <div className="reader-form">
          <p lang="en">{draft.context}</p>
          {draft.kind === "word" && <a target="_blank" rel="noopener noreferrer" href={"https://dictionary.cambridge.org/dictionary/english-chinese-simplified/" + encodeURIComponent(draft.word)}>查英汉释义 ↗</a>}
          <Input.TextArea rows={3} value={draft.note} maxLength={1000} placeholder={draft.kind === "word" ? "写下中文释义或记忆提示" : "写下批注，留空只高亮"}
            onChange={event => setDraft({ ...draft, note: event.target.value })} />
          <div className="reader-tools">
            {draft.id && <Button variant="danger" disabled={saveNote.isPending} onClick={() => saveNote.mutate(true)}>移除标记</Button>}
            <Button variant="primary" disabled={saveNote.isPending} onClick={() => saveNote.mutate(false)}>
              {draft.id ? "保存修改" : draft.kind === "word" ? "加入生词本" : "保存高亮"}
            </Button>
          </div>
        </div>}
      </Modal>
    </div>
  );
}
