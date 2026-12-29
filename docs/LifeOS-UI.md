# 工作台前端迁移

保留 React 18、Router 6、Query 5、Vite 5、Tailwind 3。保留纯文本、Markdown、阅读批注偏移量与后端接口。习惯沿用今日入口。按以下路径验收。

1. 主题变量、等高线、全局布局、按钮、通知、菜单、抽屉与焦点管理。
2. 项目、任务、迭代、里程碑、看板、时间线、日历与今日联动。
3. 收支、监控、健康、日记、联系人、线索、OKR、订阅、知识库、复盘、续期与备份。
4. 清理旧依赖和覆盖样式，验证双主题、窄屏、键盘、数据写入与资源开销。

## 迁移前调用清单

| 页面或组件 | 原控件与服务 |
| --- | --- |
| App.tsx | AntdApp、ConfigProvider |
| components/CommandPalette.tsx | App、Empty、Input、Modal、Spin、Tag、Typography、InputRef |
| components/DateSort.tsx | Select |
| components/EntityLinks.tsx | App、Modal、Select |
| components/RenewalWebhook.tsx | App、Input、Modal |
| components/calendar/CalendarEventModal.tsx | App、DatePicker、Form、Input、Modal、Popconfirm、Select |
| components/calendar/ScheduleTaskModal.tsx | App、Modal、Select |
| components/layout/MobileNav.tsx | Drawer |
| components/project/CyclePlanner.tsx | InputRef、App、Checkbox、Input、Modal、Dropdown、Select |
| components/project/ProjectFormModal.tsx | InputRef、App、DatePicker、Form、Input、Modal、Select |
| components/project/TaskFormModal.tsx | InputRef、App、AutoComplete、DatePicker、Form、Input、Modal、Select |
| components/project/TaskItem.tsx | Checkbox、Popconfirm |
| components/project/TaskTimeline.tsx | Checkbox、Dropdown、Input、Tooltip |
| components/project/TimelineEditor.tsx | App、Input、Modal、Select |
| components/project/useTaskMutations.ts | FormInstance、App |
| components/tasks/TaskRecurrenceManager.tsx | App、DatePicker、Form、Input、InputNumber、Modal、Popconfirm、Select |
| hooks/useWritingDraft.tsx | App、Popconfirm |
| pages/Backup.tsx | App、Input、InputNumber、Popconfirm、Switch、Upload |
| pages/Calendar.tsx | App、Popconfirm |
| pages/Contacts.tsx | App、DatePicker、Drawer、Form、Input、InputNumber、Modal、Popconfirm、Select |
| pages/Diary.tsx | App、DatePicker、Input、Popconfirm |
| pages/Goals.tsx | App、AutoComplete、Select、DatePicker、Dropdown、Form、Input、InputNumber、Modal、Popconfirm |
| pages/Habits.tsx | App、Form、Input、InputNumber、Modal、Popconfirm、Select |
| pages/Health.tsx | App、Form、Input、InputNumber、Modal、Switch |
| pages/Leads.tsx | App、Form、Input、InputNumber、Modal、Popconfirm、Select |
| pages/Ledger.tsx | App、DatePicker、Form、Input、InputNumber、Modal、Popconfirm、Segmented、Select |
| pages/Monitors.tsx | App、Drawer、Dropdown、Form、Input、InputNumber、Modal、Popconfirm、Popover、Segmented、Select、Tooltip |
| pages/Notes.tsx | App、Input、Select、Popconfirm |
| pages/ProjectDetail.tsx | App、Dropdown、Input、Modal、Popconfirm、Select |
| pages/Projects.tsx | App、Popconfirm |
| pages/Reading.tsx | App、Input、Modal、Select、Switch |
| pages/Renewals.tsx | App、Form、Input、InputNumber、Modal、Popconfirm、Select |
| pages/Reports.tsx | App |
| pages/Tasks.tsx | App、Select |
| pages/Today.tsx | App |
| pages/routes.ts | 共享布局与组件 |
| theme/antd.ts | antdTheme、ThemeConfig |

## 实施结果

本轮在原工作树上完成前端迁移。保留原有后端、数据关系、路由、查询键及工作台的等高线和晨昏插画。修改了前端、依赖锁、测试脚本及说明。服务端控制器、Prisma schema 和迁移目录的既有变更均未改动。版本需求另见[产品路线图](LifeOS-Roadmap.md)。

| 范围 | 落地内容 |
| --- | --- |
| 组件与主题 | 采用 shadcn/ui New York 的 Button、Input、Dialog 源码并适配本项目。Radix 提供弹窗、抽屉、菜单与子菜单、浮层、提示、开关和插槽。移除旧主题、覆盖样式、组件包和图标依赖。 |
| 布局与交互 | 保留多级模块、窄屏抽屉、路由懒加载、预取和加载条。统一左右布局、面板、操作栏、焦点、输入尺寸与悬浮层级。手机顶栏增加搜索，视图切换使用 Motion mini，遵守减少动效偏好。 |
| 表单与提示 | React Hook Form 驱动受控表单和联动校验。组合框支持搜索、多选、清除和内嵌创建。原生日期输入在边界转换 Dayjs。统一重试、标签、空态、校验提示和 Sonner 通知。删除默认聚焦取消，可用 Esc 返回。 |
| 任务与今日 | 保留今日任务、习惯、KR、快速创建、收集箱、循环任务、筛选和排序。项目、里程碑、父任务变更沿用原有继承和重置逻辑。 |
| 项目与日历 | 迭代计划、结转、里程碑、拆分、依赖、批量排程、时间线共用表单与操作菜单。看板使用 dnd kit 的鼠标和长按触控传感器并保留移动按钮。任务树拖入迭代继续用原生拖放，周历与时间线保留专用指针算法。 |
| 记录与关系 | TanStack Table 呈现账本，可按时间、分类、带正负号金额排序。Recharts 双柱图按需加载，提供屏幕阅读器摘要。健康、监控、联系人、线索沿用原有数据来源、详情和写入流程。 |
| 知识与成长 | 保留日记、笔记、项目关联、复盘归档、草稿冲突处理、OKR 推进、RSS、生词标注和复习。笔记为纯文本和 Markdown，阅读位置依赖原文。未引入 Tiptap 或转换已保存内容。 |
| 系统与检索 | 保留到期 Webhook 配置、备份导入导出和替换确认。全局命令面板提供组合框语义、键盘选项滚动、错误重试，等待新查询时避免打开旧命中。 |

设计令牌集中于 `apps/web/src/styles/tokens.css`。新控件位于 `apps/web/src/components/ui`，工作台样式位于 `styles/workbench.css`。通过 `html[data-theme]` 同时控制页面、Portal 浮层和浏览器原生控件。项目特有的时间线、周历、任务树和阅读标注保留各自的业务布局。

## 构建与验证

已通过 `pnpm --filter @lifeos/web typecheck`、`pnpm --filter @lifeos/api typecheck`、`pnpm build`、`pnpm --filter @lifeos/web test:theme` 和 `git diff --check` 对本轮前端路径的检查。前端源码、运行依赖和锁文件已无旧组件库引用。

全部测试使用本地回环端口、独立临时 SQLite 和迁移。API 实例通过测试脚本注入外部采集模拟，模拟汇率、金价和硬盘数据，拒绝未注册的外部 fetch。未读取生产库，未部署或推送。

| 脚本组 | 验证结果 |
| --- | --- |
| functional、backup、restore-safe、daily、cycles、growth、reading、builtin-monitors | 8 个通过。功能组 46 项通过。包含备份恢复失败回滚、提醒边界、迭代和阅读。 |
| performance、reliability、stress | 3 个通过。临时进程异常中止后 5 条数据全部保留，20 个并发请求全部落库，500 条压力任务完成清理。 |
| keyboard、project-flow、aux-flow、workbench、writing-flow | 5 个通过。覆盖输入法、取消和焦点、断网重试、父子继承、迭代快照、三视图位置、习惯打卡、日历、批注、草稿冲突、周月归档、关系及账目操作。 |
| ui-grid、ui-forms、ui-theme、ui-perf | 4 个通过。18 个入口 × 390、820、1440 三档宽度 × 两种主题，共 108 组。检查页面内容、主区域溢出与控制台。验证看板拖列、周历跨日拖动后从项目重新读取结果、内联新建、两步删除、503 重试、账本排序及图表合计。独立主题测试每个主题检查 17 页 168 个文字样本与三次切换。 |

### 复跑

先安装工作区锁定依赖和可运行的 Chrome。浏览器脚本通过 PLAYWRIGHT_PATH 指向本机 Playwright 包目录。以下命令在仓库根目录运行。每个前端脚本独立启动实例，避免前一组写入干扰后续组。

```sh
pnpm build
pnpm --filter @lifeos/web test:theme
pnpm bundle:report
cd apps/api
export LIFEOS_TEST_EMPTY=1 CHROME_CHANNEL=chrome
node scripts/with-test-instance.mjs test-functional.mjs test-backup.mjs test-cycles.mjs test-reading.mjs test-growth.mjs test-builtin-monitors.mjs test-performance.mjs test-reliability.mjs test-stress.mjs
for suite in daily restore-safe keyboard project-flow aux-flow workbench writing-flow ui-grid ui-forms ui-theme ui-perf; do
  node scripts/with-test-instance.mjs "test-$suite.mjs" || exit 1
done
```

## 性能对比

以重构前保留的 dist 和最终构建为样本。资源使用 Vite 清单的静态导入闭包，单位沿用项目 bundle-report。交互使用同一 Chrome、空白临时库、每次新建浏览器上下文、禁用 Service Worker，各跑 15 次取中位数。旧版本通过 LIFEOS_WEB_DIST 指向保留的 dist。计时包括浏览器自动化与元素等待，不能直接当作用户端 LCP 或 INP。

| 指标 | 迁移前 | 迁移后 |
| --- | ---: | ---: |
| 首屏 JS · gzip | 176.6 KB | 143.1 KB |
| 首屏 CSS · gzip | 15.4 KB | 17.1 KB |
| 首屏合计 · gzip | 192.1 KB | 160.2 KB |
| 首屏合计 · 未压缩 | 612.3 KB | 525.7 KB |
| 全部资源 · 未压缩 | 1431.5 KB | 1266.5 KB |
| 导航起点至今日面板可见 | 129.0 ms | 113.1 ms |
| Ctrl K 至搜索框可见 | 43.9 ms | 33.3 ms |
| 点击项目至新建项目入口可见 | 118.7 ms | 131.3 ms |

首屏压缩体积下降 16.6%。项目列表切换增加 12.6 ms，首屏 CSS 增加 1.7 KB。账本首次展示趋势图仍需加载约 105 KB gzip 的图表分块。未对慢速 NAS、真实大库、真机 Safari、VoiceOver 或真实外部服务做结论。视口检查覆盖入口和关键交互，无法保证所有输入组合及异常分支没有缺陷。构建保留 Vite CJS 和 PostCSS 模块类型提示，安装时已有 NestJS 调度库 peer 警告，本轮未升级后端依赖。

## 回滚

交付的 rollback.patch 为从本轮完成态回到重构前工作树的逆向补丁，包含原有未提交文件的差异边界。补丁随测试截图存放在仓库外。保留一份副本，在仓库根目录先执行 `git apply --check /实际路径/rollback.patch`，检查成功后使用 `git apply /实际路径/rollback.patch`，再执行 `pnpm install --frozen-lockfile` 和 `pnpm build`。若后续编辑导致冲突，先合并相应文件，避免强制覆盖。回滚不需要数据库操作。

## 2026-12-29 逐页冷启动

Chrome 桌面 1280 × 840，生产构建、回环地址、空白临时 SQLite 与一个项目夹具。19 个入口各使用 10 个新浏览器上下文。页面耗时从导航到首个内容标题显示且对应主 API 响应完成，API 耗时从发出请求到读完响应。单位为毫秒。NAS 实测另计。

| 入口 | 页面中位 | 页面最慢 | 主 API 中位 | 主 API 最慢 |
| --- | ---: | ---: | ---: | ---: |
| `/` | 134 | 162 | 8 | 18 |
| `/?habits=1` | 245 | 489 | 9 | 23 |
| `/inbox` | 156 | 424 | 17 | 27 |
| `/tasks` | 160 | 217 | 11 | 22 |
| `/calendar` | 140 | 163 | 5 | 13 |
| `/projects` | 131 | 153 | 7 | 10 |
| `/projects/1` | 140 | 162 | 8 | 10 |
| `/projects/1/wiki` | 116 | 155 | 4 | 7 |
| `/goals` | 124 | 151 | 5 | 9 |
| `/areas` | 127 | 150 | 5 | 8 |
| `/notes` | 137 | 148 | 6 | 7 |
| `/reading` | 131 | 153 | 8 | 12 |
| `/reports` | 136 | 179 | 12 | 15 |
| `/ledger` | 164 | 1112 | 14 | 71 |
| `/diary` | 133 | 154 | 6 | 12 |
| `/health` | 133 | 246 | 7 | 27 |
| `/monitors` | 124 | 148 | 5 | 7 |
| `/renewals` | 133 | 160 | 5 | 6 |
| `/backup` | 118 | 130 | 5 | 10 |

领域读取超时后显示重试。模拟恢复后重新加载成功。复跑入口为 `apps/api/scripts/test-cold-load.mjs`。
