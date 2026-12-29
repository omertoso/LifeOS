<a id="zh"></a>

# LifeOS · 个人成长工作台

中文 · [English](#en) · [0.2.0 更新说明](docs/Release-0.2.0.md)

**你希望这周结束时，手里多出什么？**

LifeOS 帮你从期望的结果倒推今天要做的事。围绕一个真实项目安排时间、练习能力、留下交付证据，再用复盘决定下一步。单用户，本地优先，支持 Docker 自托管，业务数据保存在自己的 SQLite 里。

![今日工作台，示例项目为第一期城市声音播客](showcase/workbench.png)

## 第一次使用

打开顶栏的 **使用路径**，选择「把目标变成成果」。每一步都能直接跳到对应页面。以发布第一期播客为例：

| 顺序 | 进入哪里 | 做完留下什么 |
| --- | --- | --- |
| 01 | OKR | 发布一期节目，收到三条有效反馈 |
| 02 | 项目 | 拆出采访、录音、剪辑和发布任务，排好依赖 |
| 03 | 本周 | 确定周三录音，周五交付试听版 |
| 04 | 今日 | 完成提纲，记下还需要向嘉宾核实的问题 |
| 05 | 成果库 | 留下成片地址和听众反馈 |
| 06 | 周期复盘 | 比较预期和实际，给下一期选一个改进点 |

![使用路径展示当前步骤，可直接跳转到后续模块。截图使用独立测试数据](showcase/workflow.png)

## 按需要打开其他模块

- **方向不清楚**　人生蓝图 → 领域 → 机会池 → 年度规划 → OKR → 战略地图。
- **项目卡住了**　项目组合 → 项目健康度 → 行动驾驶舱 → 调整前置任务 → 看板与时间线。
- **想补一项能力**　能力地图 → 瓶颈中心 → 学习实验 → 刻意练习 → 成果库。
- **把阅读变成实践**　RSS 订阅 → 资源库 → 学习计划 → 练习。外语阅读可额外使用生词本。
- **复用一次成功经验**　项目笔记 → Markdown → 个人 SOP → 项目模板。长期知识可放在 Obsidian 中。
- **管理生活**　从钱迹导入账单，在财务概览核对支出。结合精力记录和时间投入调整下周计划。

按 ⌘K 或 Ctrl K 搜索，按 ⌘J 或 Ctrl J 快速收集。侧栏可以折叠，分组原地切换。

### 日历排期

月视图点空白处添加待办，点日期进入周视图。周视图可单击新建一小时，或上下拖选时间段，按 15 分钟对齐。工具栏里的「拖选」可以切换新建待办、新建日程、安排已有待办。拖动已有时间块可改期，拉下沿可调整时长。触屏设备先点「开启拖选」，平时可以滑动浏览。

待办的时间段保存在截止日当天，与任务列表、项目和「今日」同步。点任务日期可回到对应周。没有指定时间的待办和跨天日程放在全天栏。升级时执行 `pnpm --filter @lifeos/api db:deploy` 和 `pnpm --filter @lifeos/api exec prisma generate` 后重新构建并重启服务。

### 数据备份与恢复

进入「设置与集成 → 数据备份」。导出的 JSON 包含业务记录，未包含备份目录、Webhook 配置、投递去重记录、本机偏好和临时回收站。新文件带内容校验值，能发现意外改动。旧文件仍可核对导入。只使用来源可信的文件，备份含明文个人资料。

- **合并**　先核对新增、已存在、编号调整与关联留空的数量。编号相同但内容不同的记录保留两份，按新编号重连关联。唯一业务字段冲突时取消整批操作。缺表的旧文件仅可合并。若预览后又有写入，请重新选择文件。
- **替换**　确认前核对记录数。服务会先把当前非空业务库保存到 SQLite 文件所在目录下的 `before-restore/`，再在事务内替换。写副本失败会停止。成功后页面显示副本路径。误替换时先导出当前状态，取回对应的 `lifeos-before-*.json`，用「替换」核对并恢复。替换会清空临时回收站。
- **保管**　自动备份先落临时文件并读回，校验后再轮换。业务库为空时停止轮换。替换前副本不参与轮换，需单独管理空间和访问权限。请另存一份到不同设备。同盘副本无法防止整盘故障。当前 JSON 请求体上限为 32 MB，大文件恢复前需核对服务和代理限制。

月历拖动多日事件会保留跨度。拖动有开始日期的任务时可预览整段平移，若新截止日不早于原开始日也可只改截止日。批量顺延只处理今天之前未完成的任务，确认前请核对清单。

### RSS 与外语阅读

在「学习与突破 → RSS 订阅」添加公开 HTTPS RSS 或 Atom 源，按主题组织阅读。订阅只提供摘要时可打开原文。文章、高亮、批注、生词和复习进度保存在本地数据库。

点击单词可以听发音、记录释义并保存原句。发音依赖系统语音服务，点击「查英汉释义」会在新标签打开剑桥词典。记住的单词在 1、3、7、14、30 天后复习，忘记的词当天再练。

订阅下载限 3 MB，默认要求公网 IPv4 和有效的 HTTPS 证书。仅在使用可信 TUN 代理、确认其将公网域名映射到 198.18.0.0/15 时，才为 API 设置 `LIFEOS_READING_FAKE_IP=1`。此选项不影响内网地址拦截及 TLS 证书校验。

## 跑起来

需要 Node 20 以上和 pnpm。已有安装升级前先备份数据库，安装依赖后执行 `pnpm --filter @lifeos/api exec prisma generate` 和 `pnpm --filter @lifeos/api db:deploy`，再重新构建启动。升级时跳过示例数据。

```bash
pnpm install --frozen-lockfile
[ -f apps/api/.env ] || cp apps/api/.env.example apps/api/.env
pnpm --filter @lifeos/shared build
pnpm --filter @lifeos/api exec prisma generate
pnpm --filter @lifeos/api db:deploy
pnpm dev           # 页面 :5174 ，接口 :8100
```

打开 http://localhost:5174

构建之后由一个进程同时提供页面和接口：

```bash
pnpm start         # http://localhost:8100
```

飞牛或其它机器上可以用 Docker。启动前，在部署环境中配置 `LIFEOS_ACCESS_USER` 和 `LIFEOS_ACCESS_PASSWORD`。打开服务时，浏览器会要求输入这组凭据。联网使用时通过 HTTPS 入口访问。直接运行 Node 时默认只监听 `127.0.0.1`，配置非回环 `HOST` 时同样要求凭据。数据在命名卷 `lifeos-data` 里，删容器不会删库。

```bash
docker compose up -d --build
```

打开 http://localhost:8080

接口测试默认在 `:8199` 创建空白临时库，完成后删除。外部采集使用模拟服务。前端验收见 [迁移记录](docs/LifeOS-UI.md)。

```bash
pnpm --filter @lifeos/api test
pnpm --filter @lifeos/api test:all
```

日期按本地的 `YYYY-MM-DD` 存储。金额按分存储，页面上再显示成元。

```
apps/api         NestJS · Prisma · SQLite · /api
apps/web         React 18 · shadcn/ui · Radix UI · Tailwind 3 · Vite
packages/shared  日期、金额、两边共用的常量
```

---

<a id="en"></a>

# LifeOS · Personal workbench

[中文](#zh) · English

Start with one outcome you can verify. Break it into a project, schedule this week’s work, and capture what you delivered. Use the weekly review to decide what to change.

Open **使用路径** in the top bar for 13 guided workflows. Steps link to the relevant pages and highlight your current position. The interface is in Chinese.

- **Deliver a project** — OKR → Projects → This week → Today → Results → Review.
- **Learn through practice** — Skills → Bottlenecks → Experiments → Practice → Evidence.
- **Reuse what worked** — Project notes → Markdown → Procedures → Templates.

LifeOS is a single-user, local-first React and NestJS app backed by SQLite. The screenshots above use test data.

## Run

Node 20 or newer, and pnpm.

```bash
pnpm install --frozen-lockfile
[ -f apps/api/.env ] || cp apps/api/.env.example apps/api/.env
pnpm --filter @lifeos/shared build
pnpm --filter @lifeos/api exec prisma generate
pnpm --filter @lifeos/api db:deploy
pnpm dev           # site :5174 , API :8100
```

Open http://localhost:5174

After a build, one process serves both the site and the API:

```bash
pnpm start         # http://localhost:8100
```

On a NAS, including fnOS, set `LIFEOS_ACCESS_USER` and `LIFEOS_ACCESS_PASSWORD` in the deployment environment before starting Docker. The browser asks for those credentials. Use an HTTPS entry point for network access. The standalone Node server defaults to `127.0.0.1` and requires both credentials when `HOST` is set to a non-loopback address. Docker keeps the database in the `lifeos-data` volume. Removing the container leaves the file in place.

```bash
docker compose up -d --build
```

Open http://localhost:8080

API tests start with an empty temporary database on `:8199` by default, mock external feeds, and remove the database after the run.

```bash
pnpm --filter @lifeos/api test
pnpm --filter @lifeos/api test:all
```

A day is stored as a local `YYYY-MM-DD`. Money is stored in cents and shown in yuan.

```
apps/api         NestJS · Prisma · SQLite · /api
apps/web         React 18 · shadcn/ui · Radix UI · Tailwind 3 · Vite
packages/shared  dates, money, and constants used by both
```
