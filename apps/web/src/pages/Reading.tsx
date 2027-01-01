import { Discovery, ReadingNav } from "../components/Discovery";
import {Learning} from "../components/planning/Strategy";
import { QueryError } from "../components/ui/query-error";
import { useFeedback, WorkspaceDialog } from "@/components/ui/overlays";
import { TextInput, Textarea, Switch } from "@/components/ui/fields";
import { Combobox } from "@/components/ui/combobox";
import { useEffect, useState, useRef, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { LucideVolume2, LucideCheck, LucideBookOpen, LucideHighlighter, LucideRefreshCw } from "lucide-react";
import { Button, Chip, EmptyState, Loading, Panel, Segmented } from "../components/ui";
import { PageHead } from "../components/layout/PageHead";
import { usePersistedState } from "../components/project/useTaskMutations";
import { api } from "../lib/api";
import "../styles/reading.css";

type Plan = { id?: number; label: string; url: string; hour: number; enabled: boolean; mode?:"daily"|"all";readerMode?:"study"|"plain";lastSuccess?:string|null;lastError?: string | null };
type Location = {articleId:number;paragraph:number;offset:number};
type WordContext = Location & {id:number;text:string;article:{id:number;title:string}};
type Word = { id: number; word: string; note: string; context: string; nextReview: string; level: number; contexts?:WordContext[] };
type Summary = { planId?: number; id: number; day: string | null; title: string; source: string; readAt: string | null };
type Highlight = { id: number; paragraph: number; note: string; startOffset:number;endOffset:number };
type Article = Summary & { body: string; bookmark: number; highlights: Highlight[]; url: string | null; receipts?:{planId:number;plan:{label:string;readerMode:string}}[] };
type Catalog = {plans:Plan[];today:string;received:number;read:number;words:number;due:number};
type Page<T> = {items:T[];page:number;total:number;pageSize:number};
type Draft = { note: string; id?: number } & (
  { kind: "word"; word: string; context: string; location?:Location } |
  { kind: "highlight"; paragraph: number; articleId: number; context: string; startOffset?:number;endOffset?:number }
);

function Pagination({page,move,label}:{page?:Page<unknown>;move:(page:number)=>void;label:string}){
  if(!page||page.total<=page.pageSize)return null;
  const last=Math.ceil(page.total/page.pageSize);
  return <nav className="desk-tools p-2" aria-label={label}>
    <Button size="sm" disabled={page.page<=1} onClick={()=>move(page.page-1)}>上一页</Button>
    <span role="status">第 {page.page} / {last} 页</span>
    <Button size="sm" disabled={page.page>=last} onClick={()=>move(page.page+1)}>下一页</Button>
  </nav>;
}

function WordContexts({word}:{word:Word}){
  if(!word.contexts?.length)return null;
  return <details className="plan-fold"><summary>原文语境</summary>
    {word.contexts.map(item=><div key={item.id} className="py-1 break-words">
      <Link to={`/reading?article=${item.articleId}&paragraph=${item.paragraph}`}>{item.article.title} · 第 {item.paragraph+1} 段 ↗</Link>
      <p lang="en">{item.text}</p>
    </div>)}
  </details>;
}

function markedText(text:string,offset:number,marks:Highlight[]):ReactNode {
  const end=offset+text.length;
  const selected=marks.filter(mark=>mark.startOffset>=0&&mark.startOffset<end&&mark.endOffset>offset);
  if(!selected.length)return text;
  const stops=[...new Set([offset,end,...selected.flatMap(mark=>[Math.max(offset,mark.startOffset),Math.min(end,mark.endOffset)])])].sort((a,b)=>a-b);
  return stops.slice(0,-1).map((start,index)=>{
    const stop=stops[index+1]!;
    const part=text.slice(start-offset,stop-offset);
    return selected.some(mark=>mark.startOffset<stop&&mark.endOffset>start)?<mark key={start}>{part}</mark>:part;
  });
}
function Speak({ text }: { text: string }) {
  if (!("speechSynthesis" in window)) return null;
  return <Button variant="icon" ariaLabel="听发音" title="听发音" icon={<LucideVolume2 />} onClick={() => {
    speechSynthesis.cancel();
    const voice = new SpeechSynthesisUtterance(text);
    voice.lang = "en-US";
    speechSynthesis.speak(voice);
  }} />;
}

function Reader({ article, study, paragraph, edit, update }: {
  article: Article;
  study:boolean;
  paragraph?:number;
  edit: (draft: Draft) => void;
  update: (data: { read?: boolean; bookmark?: number }) => void;
}) {
  const [size, setSize] = usePersistedState("lifeos.reading.size", 20);
  const [positions, setPositions] = useState<Record<number,number>>({});
  const words=useQuery({queryKey:["reading","reader-words",article.id],queryFn:()=>api.get<Word[]>(`/reading/articles/${article.id}/reader-words`),enabled:study});
  const known = new Map(words.data?.map(w => [w.word, w]));
  const paragraphs = article.body ? article.body.split("\n") : [];
  useEffect(()=>{
    if(paragraph!==undefined) document.getElementById("para-"+paragraph)?.scrollIntoView({block:"center"});
  },[article.id,paragraph]);
  const count = (article.body.match(/[\p{Script=Han}]/gu)?.length ?? 0) + (article.body.match(/[a-z]+(?:['’-][a-z]+)*/gi)?.length ?? 0);
  return (
    <article className="panel reader">
      <header className="reader-meta">
        <span>{article.receipts?.map(r=>r.plan.label).join(" · ")||article.source}</span>
        <span>{article.day && article.day + " · "}{article.body?`${count} 字词 · 约 ${Math.max(1, Math.ceil(count / 150))} 分钟`:"仅链接"}</span>
        {article.url && /^https?:\/\//i.test(article.url) && <a href={article.url} target="_blank" rel="noopener noreferrer">原文 ↗</a>}
      </header>
      <h2>{article.title}</h2>
      <div className="reader-tools">
        <Button size="sm" ariaLabel="减小字号" disabled={size <= 16} onClick={() => setSize(size - 2)}>A−</Button>
        <Button size="sm" ariaLabel="增大字号" disabled={size >= 30} onClick={() => setSize(size + 2)}>A＋</Button>
        {paragraphs.length>0&&<Button size="sm" icon={<LucideBookOpen />} onClick={() => document.getElementById("para-" + article.bookmark)?.scrollIntoView({ block: "center" })}>
          书签 · 第 {article.bookmark + 1} 段
        </Button>}
        <Button size="sm" icon={<LucideCheck />} onClick={() => update({ read: !article.readAt })}>
          {article.readAt ? "已读 · 撤销" : "标为已读"}
        </Button>
      </div>
      {paragraphs.length===0?<p className="reader-hint">此订阅只提供标题和链接，请打开原文阅读。</p>:
        <p className="reader-hint">{study?"← → 选词 · Enter 记词 · ":""}选中文本后点批注，可标记段内不同位置。</p>}
      {words.isError&&<QueryError message="已保存的词条标记读取失败" retry={words.refetch}/>}
      {paragraphs.map((text, index) => {
        const marks=article.highlights.filter(h=>h.paragraph===index);
        const full=marks.find(h=>h.startOffset<0);
        let cursor = 0;
        let firstWord: number | undefined;
        const showNote = (mark?:Highlight) => edit({kind:"highlight",id:mark?.id,articleId:article.id,paragraph:index,
          context:mark&&mark.startOffset>=0?text.slice(mark.startOffset,mark.endOffset):text,note:mark?.note??"",
          startOffset:mark&&mark.startOffset>=0?mark.startOffset:undefined,endOffset:mark&&mark.endOffset>=0?mark.endOffset:undefined});
        const annotate = () => {
          const content=document.getElementById(`para-${index}-text`);
          const selection=window.getSelection();
          const range=selection?.rangeCount?selection.getRangeAt(0):null;
          if(!content||!range||range.collapsed||!content.contains(range.startContainer)||!content.contains(range.endContainer)){
            showNote(full);return;
          }
          const prefix=document.createRange();
          prefix.selectNodeContents(content);
          prefix.setEnd(range.startContainer,range.startOffset);
          const startOffset=prefix.toString().length;
          const quote=range.toString();
          if(!quote.trim()){showNote(full);return}
          const endOffset=startOffset+quote.length;
          const mark=marks.find(h=>h.startOffset===startOffset&&h.endOffset===endOffset);
          edit({kind:"highlight",id:mark?.id,articleId:article.id,paragraph:index,
            context:quote,note:mark?.note??"",startOffset,endOffset});
        };
        return (
          <section id={"para-" + index} key={index} className={"reader-para" + (full||paragraph===index ? " marked" : "")}>
            <div className="reader-margin">
              <Button variant="icon" ariaLabel={"书签移到第 " + (index + 1) + " 段"} title="读到这里" aria-pressed={article.bookmark === index}
                onClick={() => update({ bookmark: index })} icon={<LucideBookOpen />} />
              <Button variant="icon" ariaLabel={"批注第 " + (index + 1) + " 段"} title="高亮与批注" aria-pressed={!!marks.length}
                onMouseDown={e=>{if(window.getSelection()?.toString())e.preventDefault()}}
                onClick={annotate} icon={<LucideHighlighter />} />
            </div>
            <p id={`para-${index}-text`} style={{ fontSize: size }}>
              {!study?markedText(text,0,marks):text.split(/([a-z]+(?:['’-][a-z]+)*)/gi).map((token, i) => {
                const position = cursor;
                cursor += token.length;
                if (i % 2 === 0 || token.length > 100) return <span key={i}>{markedText(token,position,marks)}</span>;
                firstWord ??= i;
                const word = token.toLowerCase();
                const saved = known.get(word);
                return <button key={i} type="button"
                  tabIndex={(positions[index] ?? firstWord) === i ? 0 : -1}
                  onFocus={() => setPositions(prev => ({...prev, [index]: i}))}
                  onKeyDown={e => {
                    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.nativeEvent.isComposing) return;
                    const el = e.currentTarget;
                    const tokens=Array.from(el.parentElement?.querySelectorAll("button.reader-token")??[]);
                    const at=tokens.indexOf(el);
                    const target = e.key === "ArrowLeft" ? tokens[at-1]
                      : e.key === "ArrowRight" ? tokens[at+1]
                      : e.key === "Home" ? tokens[0]
                      : e.key === "End" ? tokens[tokens.length-1] : null;
                    if (target instanceof HTMLButtonElement) { e.preventDefault(); target.focus(); }
                  }}
                  className={"reader-token" + (saved ? " saved" : "")}
                  title={saved?.note || "加入生词本"} onClick={e => {
                    if (e.detail && window.getSelection()?.toString()) return;
                    const before = text.slice(0, position).split(/(?<=[.!?])\s+/).pop() ?? "";
                    const after = text.slice(position).split(/(?<=[.!?])\s+/)[0] ?? token;
                    const context = before.slice(-400) + after.slice(0, 600);
                    edit({kind:"word",word,id:saved?.id,note:saved?.note??"",context,
                      location:{articleId:article.id,paragraph:index,offset:position}});
                  }}>{markedText(token,position,marks)}</button>;
              })}
            </p>
            {marks.map(mark=><button key={mark.id} className="reader-note" onClick={()=>showNote(mark)}>
              {mark.startOffset>=0?text.slice(mark.startOffset,mark.endOffset).slice(0,40)+" · ":""}{mark.note||"高亮"}
            </button>)}
          </section>
        );
      })}
      <div className="reader-tools">
        {article.readAt ? <Chip tone="green">已读完</Chip> :
          <Button variant="primary" icon={<LucideCheck />} onClick={() => update({ read: true })}>读完这篇</Button>}
        <span className="reader-hint">{article.highlights.length} 处标记</span>
      </div>
    </article>
  );
}

function Review({ due, count,submit, pending }: { due: Word[];count:number; submit: (id: number, remembered: boolean) => void; pending: boolean }) {
  const [revealed, setRevealed] = useState(false);
  const [last, setLast] = useState<number>();
  const card = due.find(w => w.id !== last) ?? due[0];
  if (!card) return <section className="panel"><EmptyState code="ALL CLEAR">今日复习完成</EmptyState></section>;
  const answer = (remembered: boolean) => {
    setLast(card.id);
    setRevealed(false);
    submit(card.id, remembered);
  };
  return (
    <section className="panel review-card">
      <div className="page-eyebrow">剩余 {count} 词</div>
      <h2>{card.word} <Speak text={card.word} /></h2>
      <p lang="en">{card.context}</p>
      <WordContexts word={card}/>
      {revealed ? <>
        <strong>{card.note || "这个词还没有释义，可在生词本补充。"}</strong>
        <div className="reader-tools">
          <Button autoFocus disabled={pending} onClick={() => answer(false)}>再练一次</Button>
          <Button disabled={pending} variant="primary" icon={<LucideCheck />} onClick={() => answer(true)}>记住了</Button>
        </div>
      </> : <Button disabled={pending} onClick={() => setRevealed(true)}>显示释义</Button>}
      <small>记住后间隔复习，忘记则今天再练。</small>
    </section>
  );
}

export function ReadingPage() {
  const [params]=useSearchParams();
  const feed=params.get("feed");
  return feed?<Discovery key={feed} feed={feed}/>:<Library/>;
}
function Library() {
  const qc = useQueryClient();
  const { message, modal } = useFeedback();
  const [params, setParams] = useSearchParams();
  const wordsRequested = params.has("words");
  useEffect(() => { setTab(wordsRequested ? "words" : params.has("review") ? "review" : "read"); }, [wordsRequested, params]);
  const [tab, setTab] = useState<"read" | "words" | "review">(params.has("review") ? "review" : "read");
  const [selected, setSelected] = useState<number | undefined>(Number(params.get("article")) || undefined);
  const [draft, setDraft] = useState<Draft>();
  const noteArea = useRef<React.ComponentRef<typeof Textarea>>(null);
  const [planDraft, setPlanDraft] = useState<Plan>();
  const [search, setSearch] = useState("");
  const library = useQuery({ queryKey: ["reading","catalog"], queryFn: () => api.get<Catalog>("/reading/catalog"), refetchInterval: 60_000 });
  const [source, setSource] = useState<number>();
  const [articlePage,setArticlePage]=useState(1);
  const [wordPage,setWordPage]=useState(1);
  const {plans=[],today="",received=0,read=0,words:wordCount=0,due:dueCount=0}=library.data??{};
  const articleList=useQuery({
    queryKey:["reading","articles",source,articlePage],
    queryFn:()=>api.get<Page<Summary>>(`/reading/articles?page=${articlePage}${source?"&source="+source:""}`),
  });
  const wordList=useQuery({
    queryKey:["reading","words",tab,wordPage,search],enabled:tab!=="read",
    queryFn:()=>api.get<Page<Word>>(tab==="review"?"/reading/words?due=1":
      `/reading/words?page=${wordPage}&q=${encodeURIComponent(search.trim())}`),
  });
  const wordEntry=useQuery({
    queryKey:["reading","word",draft?.kind==="word"?draft.id:undefined],
    queryFn:()=>api.get<Word>("/reading/words/"+draft?.id),enabled:draft?.kind==="word"&&!!draft.id,
  });
  const articles=articleList.data?.items??[];
  const linkedId=Number(params.get("article"))||undefined;
  const linkedParagraph=params.has("paragraph")?Number(params.get("paragraph")):undefined;
  useEffect(()=>{
    if(linkedId){setSelected(linkedId);setTab("read");setDraft(undefined);}
  },[linkedId,linkedParagraph]);
  function chooseSource(next?:number){
    setSource(next);setArticlePage(1);setSelected(undefined);setTab("read");
    if(params.has("article") || params.has("words") || params.has("review"))setParams({}, {replace:true});
  }
  const removePlan = useMutation({
    mutationFn:(id:number) => api.del("/reading/plans/"+id),
    onSuccess:()=>{setPlanDraft(undefined);chooseSource();return refresh();},
    onError:(e:Error)=>void message.error(e.message),
  });
  const id = selected ?? articles[0]?.id;
  const article = useQuery({
    queryKey: ["reading", "article", id], queryFn: () => api.get<Article>("/reading/articles/" + id), enabled: !!id && tab === "read",
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["reading"] });
  const fail = (error: Error) => void message.error(error.message);
  const savePlan = useMutation({
    mutationFn: (values: Plan) => values.id ? api.put("/reading/plans/"+values.id,values) : api.post("/reading/plans",values),
    onSuccess: () => { setPlanDraft(undefined); void message.success("计划已保存"); return refresh(); }, onError: fail,
  });
  const deliver = useMutation({
    mutationFn: (sample: boolean) => sample ? api.post<Summary>("/reading/sample") : api.post<{ id?: number }>("/reading/sync"),
    onSuccess: result => { if(result?.id){setSelected(result.id);setTab("read");setParams({}, {replace:true});} },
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
      if (draft.kind === "word") return api.put("/reading/words", { word: draft.word, context: draft.context, note: draft.note,location:draft.location });
      return api.put("/reading/articles/" + draft.articleId + "/highlight", { paragraph: draft.paragraph, note: draft.note,
        startOffset:draft.startOffset,endOffset:draft.endOffset });
    },
    onSuccess: () => { setDraft(undefined); return refresh(); }, onError: fail,
  });
  const review = useMutation({
    mutationFn: ({ id, remembered }: { id: number; remembered: boolean }) => api.post("/reading/words/" + id + "/review", { remembered }),
    onSuccess: refresh, onError: fail,
  });

  if (library.isError && !library.data) return <QueryError retry={() => library.refetch()} />;
  if (library.isLoading) return <Loading label="读取订阅…" />;
  if (!library.data) return <div role="alert">读取失败 <Button onClick={() => void library.refetch()}>重试</Button></div>;
  const configure = () => setPlanDraft({ label:"", url: "", hour: 8, enabled: true,mode:"daily",readerMode:"study" });
  const activePlan=plans.find(p=>p.id===(source??article.data?.planId));
  const readerMode=activePlan?.readerMode??article.data?.receipts?.[0]?.plan.readerMode??"study";

  return (
    <div>
      <ReadingNav/>
      <PageHead title="RSS 订阅" desc={`${plans.length} 个订阅源 · 今日收到 ${received} 篇`}
        actions={<>
          {plans.some(p=>p.enabled) && <Button icon={<LucideRefreshCw className={deliver.isPending?"animate-spin":""} />} disabled={deliver.isPending} onClick={() => deliver.mutate(false)}>立即获取</Button>}
          <Button variant="primary" onClick={configure}>添加订阅</Button>
        </>} />
      {library.data && <Learning read={read} words={wordCount} due={dueCount}/> }
      {plans.filter(p=>p.lastError).map(p=><p key={p.id} role="alert" className="reader-alert">{p.label} · {p.lastError}</p>)}
      <div className="filter-bar">
        <Combobox allowClear aria-label="按来源筛选" placeholder="全部订阅" style={{minWidth:140}} value={source}
          onChange={chooseSource} options={plans.flatMap(p=>p.id==null?[]:[{value:p.id,label:p.label}])}/>
        <Segmented value={tab} onChange={value => { setTab(value);
          const next = new URLSearchParams(params);
          next.delete("words");
          next.delete("review");
          if (value !== "read") {
            next.delete("article");
            next.set(value, "1");
          }
          setParams(next, { replace: true }); }} options={[
          { value: "read", label: "文章" }, { value: "words", label: "生词本 " + wordCount }, { value: "review", label: "复习 " + dueCount },
        ]} />
      </div>
      <div className="reading-layout">
        {tab === "read" && (article.data ? <Reader key={article.data.id} article={article.data} study={readerMode==="study"}
          paragraph={article.data.id===linkedId?linkedParagraph:undefined} edit={setDraft} update={body => progress.mutate(body)} /> :
          id ? article.isError ? <Button onClick={() => void article.refetch()}>读取失败，重试</Button> : <Loading label="读取正文…" /> :
          articleList.isLoading?<Loading label="读取文章目录…"/>:
          <article className="panel reader reader-start">
            {plans.length ? <EmptyState>暂无文章，启用订阅后可立即获取。</EmptyState> : <>
            <div className="page-eyebrow">STARTER · 试读</div>
            <h2 lang="en">The Library at the Last Stop</h2>
            <p lang="en">At the last stop on the number six bus, a tiny library opens every morning at seven. There is no librarian.</p>
            <Button icon={<LucideBookOpen />} disabled={deliver.isPending} onClick={() => deliver.mutate(true)}>开始试读</Button></>}
          </article>)}
        {tab === "review" && (wordList.isError?<QueryError retry={wordList.refetch}/>:!wordList.data?<Loading label="读取待复习词条…"/>:
          <Review due={wordList.data.items} count={wordList.data.total} submit={(id, remembered) => review.mutate({ id, remembered })} pending={review.isPending} />)}
        {tab === "words" && <Panel title="生词本" count={wordList.data?.total??wordCount} bodyClassName="panel-body-pad">
          <TextInput allowClear placeholder="搜索单词或释义" value={search} onChange={event => {setSearch(event.target.value);setWordPage(1)}} />
          {wordList.isError?<QueryError retry={wordList.refetch}/>:!wordList.data?<Loading label="读取生词本…"/>:
            !wordList.data.items.length&&<EmptyState>没有匹配的单词。精读时点单词即可收藏。</EmptyState>}
          {wordList.data?.items.map(w => <div key={w.id} className="vocab-row">
            <b>{w.word}</b><Speak text={w.word} /><span>{w.note || "待补充释义"}</span>
            <small>{w.nextReview <= today ? "今天复习" : w.nextReview + " 复习"}</small>
            <Button size="sm" onClick={() => setDraft({ ...w, kind: "word" })}>编辑</Button>
          </div>)}
          <Pagination page={wordList.data} move={setWordPage} label="生词分页"/>
        </Panel>}
        <aside className="col">
          <Panel title="订阅源" count={plans.length} bodyClassName="panel-body-pad">
            {plans.length ? plans.map(p=><div key={p.id} className="reader-tools">
              <Button size="sm" onClick={()=>chooseSource(p.id)}>{p.label}</Button>
              <small>{p.enabled ? p.hour+":00 · "+(p.mode==="all"?"全部收取":"每日精选") : "暂停"}</small>
              {p.lastSuccess&&!p.lastError&&<small>最近检查 {new Date(p.lastSuccess).toLocaleString()}</small>}
              <Button size="sm" onClick={()=>setPlanDraft(p)}>设置</Button>
            </div>) : <span>添加 RSS 或 Atom 地址，可分别设置每日投递时间。</span>}
          </Panel>
          <Panel title="阅读记录" count={articleList.data?.total}>
            {articleList.isError?<QueryError retry={articleList.refetch}/>:articles.length ? <div className="reader-archive">{articles.map(item =>
              <button type="button" key={item.id} aria-current={tab === "read" && id === item.id} onClick={() => {
                setSelected(item.id); setTab("read");setParams({}, {replace:true});window.scrollTo({ top: 0 });
              }}>
                <small>{item.day === today ? "今天" : item.day ?? "试读"} · {item.readAt ? "已读" : "未读"}</small>
                <b>{item.title}</b>
              </button>)}</div> : <div className="panel-body-pad reader-hint">试读或订阅后，文章会保存在这里。</div>}
            <Pagination page={articleList.data} move={setArticlePage} label="文章分页"/>
          </Panel>
        </aside>
      </div>

      <WorkspaceDialog title={planDraft?.id ? "编辑订阅" : "添加订阅"} open={!!planDraft} onCancel={() => setPlanDraft(undefined)}
        okText="保存计划" cancelText="取消" confirmLoading={savePlan.isPending} okButtonProps={{ disabled: !planDraft?.url.trim() || !planDraft.label.trim() }}
        onOk={() => planDraft && savePlan.mutate(planDraft)}>
        {planDraft && <div className="reader-form">
          <label>订阅名称<TextInput value={planDraft.label} maxLength={60} placeholder="英语积累、科技资讯、设计灵感…" onChange={e=>setPlanDraft({...planDraft,label:e.target.value})}/></label>
          <label>RSS / Atom 订阅地址
            <TextInput value={planDraft.url} placeholder="https://example.org/feed.xml" onChange={e => setPlanDraft({ ...planDraft, url: e.target.value })} />
          </label>
          <div><Button size="sm" onClick={() => setPlanDraft({ ...planDraft, label:planDraft.label || "英语积累", url: "https://www.nasa.gov/feed/" })}>填入 NASA 英文订阅源</Button></div>
          <label>收取方式<select value={planDraft.mode??"daily"} onChange={e=>setPlanDraft({
            ...planDraft,mode:e.target.value==="all"?"all":"daily",readerMode:e.target.value==="all"?"plain":"study",
          })}><option value="daily">每日精选一篇</option><option value="all">收取全部新条目</option></select></label>
          <label>阅读方式<select value={planDraft.readerMode??"study"} onChange={e=>setPlanDraft({
            ...planDraft,readerMode:e.target.value==="plain"?"plain":"study",
          })}><option value="study">英文精读与生词</option><option value="plain">普通阅读</option></select></label>
          <div className="reader-tools">
            <Switch checked={planDraft.enabled} onChange={enabled => setPlanDraft({ ...planDraft, enabled })} aria-label="自动推送" />每天
            <Combobox value={planDraft.hour} aria-label="推送时间" style={{ width: 110 }} onChange={hour => setPlanDraft({ ...planDraft, hour })}
              options={Array.from({ length: 24 }, (_, value) => ({ value, label: String(value).padStart(2, "0") + ":00" }))} />
            推送到「今日」
          </div>
          {planDraft.id && <Button size="sm" onClick={()=>modal.confirm({title:"取消订阅？",content:"保留已获取的文章、批注和单词。",onOk:()=>removePlan.mutateAsync(planDraft.id!)})}>取消订阅</Button>}
          <p className="reader-hint">按服务端本地时间收取。全部模式每次检查订阅源最近 100 条。正文以订阅源提供的内容为准。</p>
        </div>}
      </WorkspaceDialog>
      <WorkspaceDialog title={draft?.kind === "word" ? <>{draft.word} <Speak text={draft.word} /></> : "段落高亮与批注"}
        afterOpenChange={visible => { if (visible) noteArea.current?.focus(); }} open={!!draft} onCancel={() => setDraft(undefined)} footer={null}>
        {draft && <div className="reader-form">
          <p lang="en">{draft.context}</p>
          {draft.kind === "word" && <>
            <a target="_blank" rel="noopener noreferrer" href={"https://dictionary.cambridge.org/dictionary/english-chinese-simplified/" + encodeURIComponent(draft.word)}>查英汉释义 ↗</a>
            {wordEntry.data&&<WordContexts word={wordEntry.data}/>}
          </>}
          <Textarea ref={noteArea} rows={3} value={draft.note}
            aria-label={draft.kind === "word" ? "单词释义" : "段落批注"}
            onKeyDown={e => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && !e.repeat && !e.nativeEvent.isComposing && !saveNote.isPending) {
                e.preventDefault();
                saveNote.mutate(false);
              }
            }} maxLength={1000} placeholder={draft.kind === "word" ? "写下中文释义或记忆提示" : "写下批注，留空只高亮"}
            onChange={event => setDraft({ ...draft, note: event.target.value })} />
          <div className="reader-tools">
            {draft.id && <Button variant="danger" disabled={saveNote.isPending} onClick={() => saveNote.mutate(true)}>移除标记</Button>}
            <Button variant="primary" disabled={saveNote.isPending} onClick={() => saveNote.mutate(false)}>
              {draft.id ? "保存修改" : draft.kind === "word" ? "加入生词本" : "保存高亮"}
            </Button>
          </div>
        </div>}
      </WorkspaceDialog>
    </div>
  );
}
