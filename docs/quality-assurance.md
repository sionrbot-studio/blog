# 质量保证：从开发到交付

本文描述仓库配置的检查与测试契约。**事实**指可在所链接源码或配置中复核的行为；**推断**说明这些事实的含义。配置存在、测试包含某项断言，与某次运行实际成功是不同证据：判断一次变更是否通过，应读取对应运行的退出状态、报告及 CI 记录，而不能仅凭测试文件存在。[命令入口](../package.json)、[测试运行报告](../tests/support/run-e2e.ts)、[交付核验要求](agents/closeout.md)

## 0. 需求与设计时：明确可验收的行为

**事实：**语言规格把已确认的产品要求与工程实现约定分开，并列出验收含义；相关 ADR 记录 URL 决定界面语言、界面翻译与作者原文分离的决策，语言测试指南将这些契约映射到静态、单元、构建和浏览器检查。新增或修改行为时，可沿这条对应关系确定受影响的断言。[语言规格](i18n-spec.md)、[语言路由决策](adr/0001-url-determines-ui-language.md)、[内容共享决策](adr/0002-share-original-content-across-ui-languages.md)、[语言测试契约](../tests/I18N.md)

## 1. 开发时：先检查源码和快速逻辑

**事实。** 项目沿用 Astro 严格 TypeScript 配置。`vp run check` 先用 `astro sync` 生成内容集合类型，再用原生 TypeScript 和 Astro content mapper 对 TypeScript 和 `.astro` 文件做类型检查，包括模板表达式和组件 props。新检出应先运行这条命令，再做其余检查。[tsconfig.json](../tsconfig.json)、[package.json](../package.json)、[vite.config.ts](../vite.config.ts)

**事实。** `vp check` 运行 Vite+ 的格式、lint 和 tsrs 类型检查。`vp run lint` 运行 Oxlint 和面向 `.astro` 文件的 ESLint，后者检查模板规则和变量作用域，并在判断 `prefer-const` 时识别模板表达式中的赋值。Oxfmt 配置包含 Astro 与 Tailwind 类排序。[vite.config.ts](../vite.config.ts)、[eslint.config.js](../eslint.config.js)

**事实：**常规本地验证顺序如下；构建使用 `vp run build`，因为项目规则明确区分 Astro 脚本与 Vite+ 内建命令。完整测试的操作说明见现有测试指南。[AGENTS.md](../AGENTS.md)、[测试指南](../tests/TESTING.md)

```sh
vp install
vp run check
vp check
vp run lint
vp run i18n:check
vp run test:unit
vp run test:unit:tz
vp run build
vp run test:build
```

**事实：**单元测试由 `vp test --project unit` 选择 `tests/unit/**/*.test.ts`，主要检查文章与标签路径、部署子路径、日期和语言逻辑，也包含发布与部署工具的契约测试。日期专用命令分别在 UTC、America/Los_Angeles、Asia/Singapore 子进程运行，检查时区变化下的日期输出。单元层把 `astro:content` 指向会拒绝集合访问的 stub，内容集合必须进入真实构建测试。[测试项目配置](../vite.config.ts)、[文章路径](../tests/unit/posts.test.ts)、[部署子路径](../tests/unit/base-path.test.ts)、[日期](../tests/unit/dates.test.ts)、[时区运行器](../tests/support/run-date-timezones.ts)、[语言逻辑](../tests/unit/i18n.test.ts)、[内容 stub](../tests/support/astro-content.stub.ts)、[发布工具测试](../tests/unit/release.test.ts)

**事实：**翻译检查使用 `x18n check --strict`，扫描字面量 `t.key`，自定义识别 `{name}` 占位符。字典单元测试还要求键集合一致、值去空白后非空；工具集成测试包含未知键、缺失/空翻译、占位符变化、未使用键和拒绝错误写入的控制组。[x18n 配置](../x18n.config.ts)、[命令入口](../package.json)、[字典测试](../tests/unit/i18n.test.ts)、[工具探针](../tests/build/tooling/x18n-tooling.test.ts)

## 2. 内容或模板变更后：检查真实构建产物

**事实：**构建测试使用独立的 `build` 项目，最多两个 worker 并行运行测试文件，文件内测试保持顺序执行，测试和 hook 超时均为 180 秒。需要修改内容、配置或故意引入错误的场景通过临时副本构建，隔离源码、输出和缓存；fixture 复用依赖目录，结束时清理临时目录并保留诊断。部分默认路由和隔离断言依赖根目录 `dist`，因此先构建当前源码。[测试配置](../vite.config.ts)、[fixture 实现](../tests/support/build-fixture.ts)、[默认路由测试](../tests/build/routes.test.ts)、[隔离测试](../tests/build/tooling/isolation.test.ts)

| 验证对象       | 源码中定义的契约（事实）                                                                                      | 一手证据                                                                                                           |
| -------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 发布与分页     | 生产页面、列表、feed 等排除草稿；dev 可见草稿；顺序、标签归一化、分页内容和相邻链接准确                       | [publication](../tests/build/publication.test.ts)、[pagination](../tests/build/pagination.test.ts)                 |
| 内容 schema    | 非法日期、语言和缺失图片替代文本失败，并用修正后的内容验证成功路径；缺省 tags、draft、lang 正确               | [schema](../tests/build/schema.test.ts)、[description 控制组](../tests/build/schema.test.ts)                       |
| 渲染           | Markdown/MDX 数学与化学公式、错误公式保留、按需 KaTeX CSS、表格、任务复选框和共享页面数学样式                 | [rendering](../tests/build/rendering.test.ts)、[page-math](../tests/build/page-math.test.ts)                       |
| SEO 与部署路径 | canonical、OG、JSON-LD、RSS、sitemap、robots 一致；JSON-LD 转义；根路径和子路径；旧文章地址无重定向地返回 404 | [seo](../tests/build/seo.test.ts)、[base-path](../tests/build/base-path.test.ts)                                   |
| 双语页面       | 中英文 UI、原文内容与语言属性、页面身份、导航配置、canonical/hreflang、RSS 原文去重                           | [i18n](../tests/build/i18n.test.ts)、[navigation-config](../tests/build/navigation-config.test.ts)                 |
| 搜索           | Pagefind 索引只收录已发布原文一次、正确部署前缀、查询结果与静态运行时资源                                     | [search](../tests/build/search.test.ts)                                                                            |
| 测试基础设施   | fixture 间缓存/内容隔离，不改变源码和根 dist；SIGINT/SIGTERM 后清理子进程与临时目录且保留日志                 | [isolation](../tests/build/tooling/isolation.test.ts)、[interruption](../tests/build/tooling/interruption.test.ts) |

**事实：**普通只读构建使用 `createBuiltFixture({ name, posts, siteUrl })`，集中校验构建成功并在失败时清理临时目录；非法 schema、源码配置编辑及 dev/preview/进程场景使用底层 `createFixture`。发布与分页断言继续检查草稿排除、精确分页内容、相邻地址和同源链接；fixture 不再包含业务源码变异开关。一次性敏感度验证应在临时副本确认构建成功、指定断言拒绝错误输出，并在恢复后通过同一契约，证据保存到忽略报告目录。[fixture](../tests/support/build-fixture.ts)、[发布契约](../tests/build/publication.test.ts)、[分页契约](../tests/build/pagination.test.ts)、[测试指南](../tests/TESTING.md)

## 3. 交互变更后：在浏览器里检查用户行为

**事实：**生产回归通过 `test:e2e` 与 `test:e2e:ai` 包装器运行 Astro preview。每个变体（包括 `default`）均建立独立临时 fixture 并自行构建，不读取也不覆盖根 `dist`；运行器验证 manifest，默认选择 Chromium 的 desktop（1280×800）与 narrow（360×800），可另选 WebKit（360×800）；`production-path` 仅使用 desktop，`i18n` 三目标统一使用 `zh-CN` 浏览器语言。确定性回归使用两个 worker，AI 检查使用单 worker；均为零重试并在失败时保留 trace（`retain-on-failure`）。[命令入口](../package.json)、[运行器](../tests/support/run-e2e.ts)、[目标配置](../tests/support/e2e-targets.ts)、[fixture 变体](../tests/support/e2e-variants.ts)

| 变体             | 确定性浏览器契约（事实）                                                                                                                                                                  | AI 补充（事实）                                                                                                          |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| default          | 文章/标签导航、404、主题持久化与系统变化、存储失败、键盘跳转与焦点、视口适配、禁用表单、搜索弹窗的焦点/滚动/状态恢复、空结果/竞态/不可用索引。[源码](../tests/e2e/deterministic/default/) | 无 AI 变体；行为由确定性测试验证。                                                                                       |
| rendering        | 宽表格、代码、公式在桌面与窄屏均局部滚动，页面不横向溢出，嵌入控件可用。[源码](../tests/e2e/deterministic/rendering/reading.e2e.ts)                                                       | 将内容定位到视口后，在浅色与深色模式下以截图判断文字对比、遮挡和可读性。[源码](../tests/e2e/ai/rendering/reading.e2e.ts) |
| configured-forms | 原生必填/email 验证、POST 字段、隐藏字段、弹窗和单次提交。[源码](../tests/e2e/deterministic/configured-forms/submission.e2e.ts)                                                           | 无 AI 变体；提交由确定性测试验证。                                                                                       |
| i18n             | 双向切换、页面/锚点身份、URL 优先、刷新、阻止脚本时导航、下拉菜单与 360px 布局。[源码](../tests/e2e/deterministic/i18n/navigation.e2e.ts)                                                 | 不提供 AI 变体，运行器显式拒绝该组合。[源码](../tests/support/run-e2e.ts)                                                |

**事实：**表单 fixture 使用假凭据，提交请求被拦截；断言检查方法、payload 与请求数量。因此这层验证表单客户端契约，并不验证第三方服务实际投递。[表单 fixture](../tests/support/e2e-variants.ts)、[拦截与断言](../tests/support/e2e-forms.ts)

**事实：**全部浏览器变体均在独立 fixture 内构建与预览（根路径变体使用 `https://fixture.example/`，`production-path` 使用 `https://fixture.example/blog/`），无需覆盖 `SITE_URL` 或先构建根 `dist`。runner 将构建使用的 `siteUrl` 传给 preview，并记录源码 SHA 与工作区是否有修改。[测试指南](../tests/TESTING.md)、[子路径断言](../tests/build/base-path.test.ts)

```sh
vp exec e2e-web install chromium webkit
vp run test:e2e --target desktop,narrow,webkit
vp run test:e2e --variant rendering --target desktop,narrow,webkit
vp run test:e2e --variant configured-forms --target desktop,narrow,webkit
vp run test:e2e --variant i18n --target desktop,narrow,webkit
vp run test:e2e --variant production-path
```

**事实：**`production-path` 在独立 `/blog/` fixture 中串起首页、固定文章、真实 Pagefind 唯一词搜索、中文切换及同篇原文；搜索不改变文章 URL，切换语言后重新打开搜索时输入为空；精确验证路径、结果数量和原文身份，不覆盖根 `dist`。专项 `test:e2e:visual` 只运行 rendering 截图可读性检查；AI 入口默认 rendering 并拒绝其他变体；生产路径桌面贯通与四套三目标确定性测试均进入 CI `verify`。[生产路径测试](../tests/e2e/deterministic/production-path/navigation.e2e.ts)、[运行器](../tests/support/run-e2e.ts)

**事实：**AI 配置从环境或 `.env.e2e` 获取凭据，默认模型为 `gemini-4-hydrogen`（`high` 思考强度），可由 `E2E_MODEL` 覆盖，限制步骤与模型调用数。E2E 回放缓存固定使用 `projectId: 'sionrbot-blog'` 与 `.e2e/cache/`（本地默认 `read-write`，CI 自动降级为 `read-only`）；该目录已从 `.gitignore` 中放行以允许提交回放缓存，多检出目录可通过 `E2E_CACHE_DIR` 或 `--cache-dir` 共享缓存。CI 与发布工作流的浏览器套件均传入 `--strict-cache`，当已提交缓存失效时直接以 `REPLAY_STALE` 失败，避免静默消耗模型调用。交互式 E2E 未提供 manifest 时可启动桌面 dev target，固定 `APP_URL` 可复用本地 dev；生产回归应使用上述包装器。[AI 配置](../e2e.ai.config.ts)、[交互配置](../e2e.config.ts)、[目标配置](../tests/support/e2e-targets.ts)、[使用说明](../tests/TESTING.md)

## 4. 提交 PR 后：并行 worker 与 `verify` 门禁执行检查

**事实：**[CI](../.github/workflows/ci.yml) 监听 `pull_request`、`main` 分支的 `merge_group` 与手动 `workflow_dispatch`。先由 `scope` job 计算本次验证范围和浏览器矩阵，再并行运行所需 worker（`branch_gate`、`format`、`lint`、`types`、`unit`、`build`、`contracts` 两分片及 `browser` 矩阵），最后由无条件执行的 `verify` job（`if: always()`）逐项核对每个依赖 job 的结论与所选范围完全一致。`default` 浏览器变体按 `desktop`、`narrow`、`webkit` 拆分为独立 job，其余变体保持各自目标集；每个浏览器 shard 在隔离 fixture 内自行构建，`build` 与 `contracts` 各自构建根 `dist`，诊断产物仅在失败时上传且不承担验收。

[分类脚本](../scripts/ci-scope.ts) 在 `fetch-depth: 0`（`filter: blob:none`）检出上核对 PR 事件的 base/head SHA 与合并提交的两个父提交，禁用重命名检测比较整个合并结果。除完整验证（`full`）外，仅当全部变更严格属于下列单一缩窄范围并通过独立 `git diff-tree` 校验时才会缩窄检查：

- `docs`：仅改开发文档白名单（`docs/**/*.md` 及根目录 `README.md`、`AGENTS.md`、`GLOSSARY.md`、`THIRD-PARTY-NOTICES.md`），仅运行 `format`；
- `unit`：仅改 `tests/unit/**/*.test.ts`，运行 `format`、`lint`、`types`、`unit`；
- `release-meta`：同仓库进入 `release` 的 Release Please 版本 PR 且仅改 `package.json#version`、`.release-please-manifest.json`、`CHANGELOG.md`，运行 `branch_gate`、`format`、`lint`、`types`、`unit`；
- `contracts`：仅改 `tests/build/**/*.test.ts`，运行 `format`、`lint`、`types`、`contracts`；
- 单个确定性浏览器变体：仅改 `tests/e2e/deterministic/<variant>/**/*.e2e.ts`，运行 `format`、`lint`、`types` 及该变体对应的 `browser` 矩阵。

`merge_group`、`workflow_dispatch`、混合改动、共享支持文件改动或识别异常均执行 `full`。workflow 不设置 `paths` / `paths-ignore`，`verify` 始终产生检查结果。分类边界与门禁逻辑由 `tests/unit/ci-scope.test.ts` 与 `tests/unit/ci-workflow.test.ts` 验证。

**事实：**[PR title](../.github/workflows/pr-title.yml) 独立验证 Conventional Commit 标题并响应标题编辑。分支规则应要求 `verify` 与 `title`；远端当前配置需要另行读取，不能从仓库文件推断已启用。[发布设置](releasing.md)

**事实：**Lighthouse 保留配置和按需命令，采样页面各运行三次并应用其分数阈值；它不属于必需 PR 检查。AI 仅保留 rendering 截图可读性专项。内部链接检查仍在 `verify` 执行，跳过外站。[Lighthouse](../lighthouserc.cjs)、[测试指南](../tests/TESTING.md)、[CI](../.github/workflows/ci.yml)

## 5. 发布与部署：固定源码后重新验证

**事实：**`release` push 由[版本 PR 维护 workflow](../.github/workflows/release-please.yml) 更新版本和变更说明，不直接部署。合并同仓库版本 PR 到 `release` 后，[发布 workflow](../.github/workflows/release.yml) 固定事件中的完整 merge SHA；[固定候选脚本](../scripts/release-fixed.ts) 验证 PR 身份、稳定版本文件、当前 checkout、pending 状态和 tag SHA。

**事实：**同一发布 workflow 还接受内容部署的手动触发：执行 ref 必须是 `release`，完整输入 SHA 必须等于事件 SHA 和当前 `release` HEAD。内容候选沿用最新稳定软件版本与 tag，并验证从软件 tag 到候选的累计差异属于内容白名单；它不创建软件版本、tag 或 Release。[候选验证](../scripts/release-fixed.ts)、[内容范围校验](../scripts/release-content.ts)、[发布指南](releasing.md)

**事实：**软件发布与内容部署都执行完整核心检查和确定性浏览器验证，再分别构建 Pages 子路径和 Workers 根路径，对实际目标产物检查路径、SEO 与搜索资源。Pages 在 Workers 构建前独立保存；两站仅消费当前 run/attempt 的各自产物。软件候选全部验证与构建成功后才公开 Release；历史公开版本只复用，不改 notes、tag 或资产，draft、prerelease 或冲突 tag 阻断。[发布 workflow](../.github/workflows/release.yml)、[产物检查](../scripts/check-production-output.ts)

**事实：**部署前两站各自要求软件基线仍为最新稳定版本，且候选 SHA 仍是 `release` HEAD；过时候选跳过。两站 job 独立尝试部署与 GET smoke，任一失败使整体失败。发布与部署共用 `release-production` 保留等待任务的队列，版本 PR 维护使用 `release-pr-release`；软件发布后单独刷新下一版本 PR。[发布 workflow](../.github/workflows/release.yml)、[部署准入](../scripts/release-fixed.ts)、[smoke](../scripts/smoke-site.ts)

**事实：**临时故障须在原 run 选择 Re-run all jobs，重新验证构建；部署单独重试拒绝旧 attempt 输出。未公开软件候选的源码缺陷需经明确授权退役 pending，再从修复准备新候选；已公开历史保持不变。内容修复沿用内容范围校验，超出范围的修复进入软件发布流程。[发布与恢复指南](releasing.md#inspect-and-retry)

**推断：**PR 通过、软件 Release 公开和站点可用是不同结论：依据是发布重新验证固定 SHA，每个平台有独立部署与 smoke 步骤，且内容部署不创建 Release。收尾需分别核对这些结果，不能用本地 preview 或公开 Release 代替线上验收。[收尾指南](agents/closeout.md)

## 6. 失败诊断与覆盖边界

**事实：**构建 fixture 将 manifest、构建日志、退出结果和解析后的配置放入 `tests/test-results/build/`；E2E 包装器默认将 manifest、runner/result、编排错误、preview 日志、JUnit 与失败 trace 写入稳定的 `.e2e/runs/latest/<mode>/<variant>/`（以复用 `timings.json` 调度与 `--last-failed`；传 `--archive` 可写入带时间戳的独立目录）。CI 在失败时上传诊断产物。排障应优先读取失败断言、退出状态和对应日志，而不是仅凭 workflow 已结束判断成功。[fixture](../tests/support/build-fixture.ts)、[E2E runner](../tests/support/run-e2e.ts)、[报告配置](../tests/support/e2e-targets.ts)、[CI](../.github/workflows/ci.yml)

以下边界必须在解释测试结果时保留：

- **事实：**Lighthouse 只采样配置页面，内部链接检查跳过外站；不能据此宣称全站性能或外链可用。[Lighthouse](../lighthouserc.cjs)、[链接命令](../.github/workflows/ci.yml)
- **事实：**浏览器目标是固定 viewport 的 Chromium/WebKit；可读性使用模型视觉判断，未建立像素差异基线。**推断：**这些结果不能证明真实手机、全部浏览器或所有辅助技术兼容。[目标配置](../tests/support/e2e-targets.ts)、[视觉断言](../tests/e2e/ai/rendering/reading.e2e.ts)、[键盘测试](../tests/e2e/deterministic/default/accessibility.e2e.ts)
- **事实：**无脚本场景用 CSP 阻止脚本，并非禁用浏览器 JavaScript；翻译使用扫描器匹配文本引用，空白翻译的工具缺口由字典单元测试补充。[浏览器场景](../tests/e2e/deterministic/i18n/navigation.e2e.ts)、[扫描器](../x18n.config.ts)、[工具探针](../tests/build/tooling/x18n-tooling.test.ts)、[字典测试](../tests/unit/i18n.test.ts)
- **事实：**发布 workflow 的两站 smoke 检查首页、中文页、Pagefind JS 和随机不存在地址的状态、MIME 及非空 JS，并拒绝 HTML fallback；传播重试有共享总时限。**推断：**这能验证所请求资源当时的托管响应，但不能证明完整业务交互或第三方表单投递。[发布 workflow](../.github/workflows/release.yml)、[smoke](../scripts/smoke-site.ts)
