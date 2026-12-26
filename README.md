<a id="zh"></a>

# LifeOS <sup>0.1.3</sup>

中文 · [English](#en)

本地的个人生活工作台。界面参考《明日方舟：终末地》设计风格。

单用户，免登录。账本、日记和监控都在你自己的 SQLite 里，仓库不带数据库。

下面是示例数据铺满后的界面。

| 今日 | 任务 |
| --- | --- |
| ![今日：待办、习惯、目标、支出和监控信号](showcase/today.png) | ![任务：未完成列表，带优先级、项目和截止日期](showcase/tasks.png) |
| 记账 | 监控 |
| ![记账：本月收支、分类占比、六个月趋势和流水](showcase/ledger.png) | ![监控：硬盘、黄金和汇率的走势](showcase/monitors.png) |

![项目工作区：里程碑、任务树和进度](showcase/project.png)

## 工作台

```
今日          今天还剩什么
行动          任务 · 日历 · 习惯
记录          记账 · 日记 · 健康 · 监控
关系          联系人 · 线索
成长          目标 · 英语阅读 · 周报月报
沉淀          知识库 · 项目 · 到期提醒
系统          数据备份
```

项目里面是一条链：项目 → 里程碑 → 任务 → 子任务，最多 6 层。勾掉子任务，上面的进度一起变。

按下 ⌘K，输入 `#` 就会列出功能。方向键选择，回车执行。`#笔记 晚上想起来的一句` 会直接放进知识库收件箱。任务、项目、习惯、目标、日记、联系人、线索、到期和体重用同一种句子。不加 `#` 的时候，它是搜索。

记账可以按月导入、导出钱迹账单，同一笔按单号更新。监控可以手记，也可以每天自动采集美元汇率、上海黄金 Au99.99，以及 4TB 机械硬盘的整盘人民币。图标自己填。

项目列表、项目工作区、任务、目标和到期提醒支持按创建时间或截止日期升降序排列。无截止日期的项目始终排在最后。任务与知识库还支持按更新时间排序。选择保存在当前浏览器，项目的已保存视图也会记住排序。

### 日历排期

月视图点空白处添加待办，点日期进入周视图。周视图可单击新建一小时，或上下拖选时间段，按 15 分钟对齐。工具栏里的「拖选」可以切换新建待办、新建日程、安排已有待办。拖动已有时间块可改期，拉下沿可调整时长。触屏设备先点「开启拖选」，平时可以滑动浏览。

待办的时间段保存在截止日当天，与任务列表、项目和「今日」同步。点任务日期可回到对应周。没有指定时间的待办和跨天日程放在全天栏。升级时执行 `pnpm --filter @lifeos/api db:deploy` 和 `pnpm --filter @lifeos/api exec prisma generate` 后重新构建并重启服务。

### 每日英语

在「成长 → 英语阅读」试读，或点「订阅 RSS」填写公开的 HTTPS RSS / Atom 地址，也可选用 NASA 示例。单用户可以配置一个订阅源。按服务端本地时间，每天投递一篇到「今日」，服务重启后会补取当天的文章。源站没有新文章或请求失败时每小时重试。订阅只含摘要时可点原文查看全文。文章、书签、段落高亮、批注、生词和复习进度都保存在本地数据库，并随备份一起导出。

点击单词可以听发音、记录释义并保存原句。发音依赖系统语音服务，点击「查英汉释义」会在新标签打开剑桥词典。记住的单词在 1、3、7、14、30 天后复习，忘记的词当天再练。

订阅下载限 3 MB，默认要求公网 IPv4 和有效的 HTTPS 证书。仅在使用可信 TUN 代理、确认其将公网域名映射到 198.18.0.0/15 时，才为 API 设置 `LIFEOS_READING_FAKE_IP=1`。此选项不影响内网地址拦截及 TLS 证书校验。

## 跑起来

需要 Node 20 以上和 pnpm。已有安装升级前先备份数据库，安装依赖后执行 `pnpm --filter @lifeos/api exec prisma generate` 和 `pnpm --filter @lifeos/api db:deploy`，再重新构建启动。升级时跳过示例数据。

```bash
pnpm install
pnpm db:migrate
pnpm db:seed       # 示例数据，会清空当前库
pnpm dev           # 页面 :5174 ，接口 :8100
```

打开 http://localhost:5174

构建之后由一个进程同时提供页面和接口：

```bash
pnpm start         # http://localhost:8100
```

飞牛或其它机器上可以用 Docker。数据在命名卷 `lifeos-data` 里，删容器不会删库。

```bash
docker compose up -d --build
```

打开 http://localhost:8080

接口测试会复制一份数据库，在 `:8199` 上跑完即删，不会写你正在用的库。

```bash
pnpm --filter @lifeos/api test
pnpm --filter @lifeos/api test:all
```

日期按本地的 `YYYY-MM-DD` 存储。金额按分存储，页面上再显示成元。

```
apps/api         NestJS · Prisma · SQLite · /api
apps/web         React 18 · Ant Design 5 · Tailwind · Vite
packages/shared  日期、金额、两边共用的常量
```

---

<a id="en"></a>

# LifeOS <sup>0.1.3</sup>

[中文](#zh) · English

A local life workbench for one person. The interface follows the design language of *Arknights: Endfield*.

No account. No login. The ledger, the diary, and the monitors live in a SQLite file on your machine. This repository does not include a database.

The same screens, filled with the sample dataset:

| Today | Tasks |
| --- | --- |
| ![Today: open work, habits, goals, spending, and monitor signals](showcase/today.png) | ![Tasks: the open list, with priority, project, and due day](showcase/tasks.png) |
| Ledger | Monitors |
| ![Ledger: this month, category share, a six-month trend, and the entries](showcase/ledger.png) | ![Monitors: drive, gold, and the dollar rate](showcase/monitors.png) |

![Project workspace: milestones, the task tree, and progress](showcase/project.png)

## The bench

```
Today        what is still open
Action       tasks · calendar · habits
Record       ledger · diary · health · monitors
Relations    contacts · leads
Growth       goals · English reading · weekly and monthly reports
Archive      notes · projects · renewals
System       backup
```

Inside a project the chain is project → milestone → task → subtask, up to six levels. Checking off a subtask moves the progress above it.

⌘K understands a sentence that starts with `#`. Arrow keys move, Enter runs it. `#笔记 晚上想起来的一句` files an inbox note. `#任务`, `#项目`, `#习惯`, `#目标`, `#日记`, `#联系人`, `#线索`, `#到期`, and `#健康` create the other records in the same way. Without `#`, it searches.

The ledger imports and exports a Qianji month, and updates a row when the same bill comes in again. Monitors can be typed by hand, or collected once a day from the dollar rate, Shanghai gold Au99.99, and the RMB price of a 4TB hard drive. You choose the icon.

## Run

Node 20 or newer, and pnpm.

```bash
pnpm install
pnpm db:migrate
pnpm db:seed       # sample data; replaces the current database
pnpm dev           # site :5174 , API :8100
```

Open http://localhost:5174

After a build, one process serves both the site and the API:

```bash
pnpm start         # http://localhost:8100
```

On a NAS, including fnOS, Docker keeps the database in the `lifeos-data` volume. Removing the container leaves the file in place.

```bash
docker compose up -d --build
```

Open http://localhost:8080

API tests copy the database, run on `:8199`, and delete the copy. They do not write to the database you are using.

```bash
pnpm --filter @lifeos/api test
pnpm --filter @lifeos/api test:all
```

A day is stored as a local `YYYY-MM-DD`. Money is stored in cents and shown in yuan.

```
apps/api         NestJS · Prisma · SQLite · /api
apps/web         React 18 · Ant Design 5 · Tailwind · Vite
packages/shared  dates, money, and constants used by both
```
