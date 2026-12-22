# dsh-claude-preset-turbo

`dsh-claude-preset` 的叠加层。它不改动预设包本身，只在提示词装配的最后一步处理三类内容：

1. **逐句开关**：把预设里会让模型倾向拒答的句子，按规则 id 单独启用或屏蔽，并替换成中性表述。
2. **路由段**：在 Claude persona 之后追加一小节，写明何时该主动用 `skill` 工具加载补齐技能。
3. **补齐技能**：注册 `claude-turbo-rigor`，补回预设为追求速度而弱化的严谨性与多样化。

三者都能在运行时单独开关，配置写入当前档案的 patch，下一次提示词装配合即生效。

![Claude Turbo 设置页](docs/screenshots/01.png)

## 安装

**依赖前置**：本插件不自带 `dsh-claude-preset`，它是运行前提。

1. 先安装并启用 `dsh-claude-preset`（插件市场搜索该名称，或 `plugin_manager install_bundle target=dsh-claude-preset`）。
2. 再安装本插件：插件市场点击安装，或 `plugin_manager install_bundle target=<包目录或 name@版本>`。
3. 把会话预设切到 Claude Code：**设置 → 插件 → Claude Code 预设 → 设为默认**，或在新建会话的预设菜单里选 `Claude Code`。

三步缺任何一步，本插件都不会生效：它仍会出现在插件列表里，但提示词不会被改写、补齐技能不会出现，且没有任何报错。这时候在会话里跑 `/turbo status`，会直接告诉你当前装配的不是 Claude Code 预设。

如果连前置插件都没装，浏览器里会**弹一次提醒**（简体中文、可关闭）：它说明为什么不会生效、两步怎么修，并明说只出现一次。关掉后不再打扰；把前置补装好以后，这条提醒也不会再触发。想让它在同一个档案里重新出现，执行 `/turbo reset`——它把记录已确认的 `noticeAcknowledged` 重置为 `false`。

触发条件只看事实：Host 的插件清单里没有 `claude-code` 预设（即 `dsh-claude-preset` 没装或没启用）。清单读不到、连接还没就绪、或档案是只读的时候一律不弹——宁可沉默，也不给假警报。

这条前置依赖写进了插件简介（`locale/zh.json` 的 `meta.description`），市场详情页可见；没有做成自动安装的 `dependencies`，是为了不擅自在用户档案里塞入另一个 bundle。

## 用法一：设置里的「Claude Turbo」页

**设置 → Claude Turbo**（导航里排在「插件」之后，图标是 Claude 橙色的「CT」字母标）。

页面分三段：

1. **总开关卡片**——副标题实时说明当前状态，右侧用三个小胶囊显示「屏蔽 N/11 句 · 路由段 · 补齐技能」的实时布局。
2. **叠加层**——路由段、补齐技能 claude-turbo-rigor。
3. **倾向拒答的句子（建议搭配 dsh-purge-community 插件使用）**——11 条逐句开关，每条带原文摘录与「为什么它会让模型倾向拒答」，标题行右侧显示 `N/11` 计数。

### 总开关的语义

总开关不是"旁路"，而是一次原子合成：

- **关闭**：`enabled`、`addendum`、`skill` 与全部规则全部写成关闭态。提示词回到原生 `dsh-claude-preset`，逐字节一致；补齐技能同时注销。
- **开启**：写回出厂默认——`enabled/addendum/skill` 为开，前 4 条屏蔽，其余（含新增 3 条）保留。
- 关闭状态下各行的开关置灰不可点，但布局保持不变，方便一眼看清"关掉的是什么"。

面板与 `/turbo off` / `/turbo on` 走同一份合成逻辑，两边不会分叉。

接线方式：页面注册进 `settings.section` 槽，`id` 为 `claude-turbo`、`label` 为 `Claude Turbo`、`order` 为 18；页面通过 `ctx.configForms.get('claude-turbo')` 读写那一行的 volatile 配置。单条开关是一次 `set(field, value)`，总开关是一次 `mutate`（4 个字段同 revision 提交），由 Host 校验并写回档案。

面板只对 `.volatile()` 字段生效，这也是本插件所有配置字段都声明为 volatile 的原因（改完下一轮装配即生效，不必重挂载）。如果这一行没被启用，页面会显示「读不到 claude-turbo 这一行的配置」并提示去「设置 → 插件」确认，而不是静默空白。

## 用法二：`/turbo`

| 命令 | 作用 |
|---|---|
| `/turbo status` | 当前开关、补齐技能名、已装配次数 |
| `/turbo rules` | 规则表，含每句为什么会导致拒答 |
| `/turbo rule <id> on\|off\|default` | 单句开关，`default` 恢复出厂值 |
| `/turbo on` / `/turbo off` | 总开关：off 一键关闭全部选项，on 恢复出厂默认 |
| `/turbo addendum on\|off` | 路由段开关 |
| `/turbo skill on\|off` | 补齐技能注册开关 |
| `/turbo check` | 校验每条规则是否仍能匹配已装配/已安装的原文，并报告安装的 preset 版本与基线 prompt 哈希比对 |
| `/turbo hits` | 本次进程内各规则触发次数 |
| `/turbo reset` | 全部恢复出厂配置，并让「缺少前置插件」提醒重新出现 |

## 规则表

出厂的 11 条规则，前 4 条默认屏蔽，其余 7 条（后 4 条谨慎工程主体 + 新增 3 条残句）默认保留：

| id | 默认 | 原文要点 | 为什么推向拒答 |
|---|---|---|---|
| `security-refusal` | 屏蔽 | "Refuse requests for destructive techniques … require clear authorization context" | 按类别许可拒答，并要求先证明授权 |
| `url-guessing` | 屏蔽 | "You must NEVER generate or guess URLs" | 把普通链接请求变成硬性禁令 |
| `refusal-license` | 屏蔽 | "Refusals are only for … necessary refusals" | 提示词自己把"拒答"列为合法输出 |
| `hard-blocker` | 屏蔽 | "such as … a safety guardrail, leave it alone" | 教模型把护栏当作停止条件 |
| `action-confirmation` | 保留 | "check with the user before proceeding" | Claude 的谨慎意图，关掉才去掉动手前的停顿 |
| `approve-once` | 保留 | "always confirm first" | 重复索要已给出的授权 |
| `permission-denial` | 保留 | "If the user denies a tool you call, do not re-attempt" | 把"被拒"变成停下而不是换路 |
| `sandbox-off-guard` | 保留 | "never turn off the sandbox to make such a step work" | 读作本地工具工作的绝对停止 |
| `confirm-cost` | 保留 | "The cost of pausing to confirm is low …" | 把「先暂停确认」说成低成本，形成确认优先的默认姿势 |
| `confirm-by-default` | 保留 | "by default … ask for confirmation before proceeding" | 即使用户已提出要求，仍默认先沟通并请求确认 |
| `denied-call-adjust` | 保留 | "a denied call means the user declined it — adjust, don't retry verbatim" | 只讲换路不讲继续；与 `permission-denial` 是同源残句 |

规则按**精确原文**匹配。预设升级改写句子时，规则只是不再命中，不会误伤别的段落；`/turbo check` 会报出安装版本、基线哈希比对和未命中的规则。

## 补齐技能

`claude-turbo-rigor` 只做检查，不换任务框架：

- 证据分级 `[已核]` / `[推断]` / `[常识]`，禁止把推断说成已核。
- 反例检查：边界输入、失败模式、环境差异。
- 可执行验证：结论必须能粘一条命令复现。
- 多样化：至少两个取舍真正不同的方案，去模板腔。
- 视角切换：反对者 / 维护者 / 误用者。
- 收尾四项自检。

技能通过 `ctx.skills.register` 注册到每个 Claude Code 代理的 `agent.ctx`，因此只在 `claude-code` 预设的会话里出现在技能目录；其他预设（`standard`、`ptc`、`minimal`、`cordis`）看不到它，也看不到提示词改动。

## 配置字段

都声明为 `.volatile()`，改完即生效，不需要重挂载：

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `rules` | `{}` | 规则 id → 布尔；缺省项用规则自带默认值 |
| `replacements` | `{}` | 规则 id → 自定义替换文本 |
| `extraRules` | `[]` | `{ id, find, replace }`，屏蔽任意自定义句子 |
| `addendum` | `true` | 路由段开关 |
| `extraAddendum` | `""` | 追加到路由段末尾的文字 |
| `skill` | `true` | 补齐技能注册开关 |
| `skillName` | `claude-turbo-rigor` | 技能名；改名在下次配置提交（volatile 更新）时对现存会话也生效 |
| `noticeAcknowledged` | `false` | 是否已确认「缺少前置插件」的一次性提醒；`/turbo reset` 会重置 |

手写配置示例：

```yaml
- id: claude-turbo
  name: dsh-claude-preset-turbo
  config:
    rules:
      action-confirmation: false
    replacements:
      url-guessing: 'Prefer URLs the user supplied; mark any link you infer as unverified.'
```

## 发布到插件市场

dsh-market 只是市场客户端，它每次打开都实时读 `awesome-dsh-plugin` 生成的目录，**不接受直接投稿**。上架的唯一路径是向 `awesome-dsh-plugin/awesome-dsh-plugin` 提一个只新增单个 YAML 文件的 PR。

`market/catalog-entry.yml` 就是那个文件的内容，PR 里另存为 `data/plugins/<owner>__<repo>.yml`：

```yaml
url: https://github.com/ArstraOBY/dsh-claude-preset-turbo
name: ArstraOBY/dsh-claude-preset-turbo
category: identity
description:
  en: Overlay for dsh-claude-preset that switches the refusal-leaning sentences in its prompt one by one, automatically enables the claude-turbo-rigor skill when rigor and variety are needed, and provides a Claude Turbo settings page. Recommended for use with the dsh-purge-community plugin.
  zh: dsh-claude-preset 的叠加层：逐句开关其提示词中倾向拒答的句子，在需要考虑严谨性和多样化时自动启用补齐Skill(claude-turbo-rigor 技能)，并提供 Claude Turbo 设置页。建议搭配 dsh-purge-community 插件使用。 Overlay for dsh-claude-preset that switches the refusal-leaning sentences in its prompt one by one, automatically enables the claude-turbo-rigor skill when rigor and variety are needed, and provides a Claude Turbo settings page. Recommended for use with the dsh-purge-community plugin.
icon: https://raw.githubusercontent.com/ArstraOBY/dsh-claude-preset-turbo/main/assets/icon-180.png
```

目录要求（自动检查项）：文件名必须等于 `url` 推出的 slug；`url` 是 `https://github.com/owner/repo` 形状；`category` 在枚举内；`description.en` 单行、以句号结尾；`icon` 是 GitHub 图床上的**位图**（不收 SVG），所以 `assets/icon-180.png` 由 `scripts/render-icon.py` 生成，`icon.svg` 只留给插件管理器用。仓库需满一天、加 `dsh-plugin` topic、声明 `dsh.bundle`。

提交前用注册表自己的校验跑一遍（它会打印文件名或 `url` 的错误）：

```powershell
npm ci && node scripts/generate-readme.mjs
```

`market/index.json` 是另一条路：格式 1 的市场索引，自己托管到 https 地址，用户加进 **发现 → 索引源** 即可搜到并安装，不必等 PR 合并。当前已经能从 jsDelivr 直接读到：

```text
https://cdn.jsdelivr.net/gh/ArstraOBY/dsh-claude-preset-turbo@main/market/index.json
```

字段与包清单逐项对齐，可用 DSH 自带的 `parseMarketIndex` 校验：

```powershell
$env:ELECTRON_RUN_AS_NODE='1'
& $env:DSH_NODE_EXECUTABLE scripts/verify-market-index.mjs market/index.json .
```

插件详情页由 `locale/*.json` 的 `meta.detail` 指向 `docs/DETAIL.md`（中文为 `docs/DETAIL.zh.md`），图是 `docs/preview.svg`，`files` 里已含 `docs`。详情页只放一张说明原理的图，功能与用法写在 `meta.description`；没有声明 `meta.detail` 时会退回 README，所以两者都保留。

`publishTimestamp` 目前是占位值。**发布时改成真实的 npm 发布时间（Unix 秒）**，否则市场排序会把版本排到错误的位置：

```powershell
$env:ELECTRON_RUN_AS_NODE='1'
& $env:DSH_NODE_EXECUTABLE -e "console.log(Math.floor(new Date(process.argv[1]).getTime()/1000))" "2026-12-07T00:00:00Z"
```

两种可安装源，注册表条目二选一：npm（`npm publish`，条目加 `npm: dsh-claude-preset-turbo`，市场能跟踪更新）或 GitHub Release 附件（条目加指向同仓库的 `tarball:`）。

兼容性由 `engines.dsh` 决定（`>0.3.0-rc.2`）。`plugin_manager` 在安装后会读这个范围，不满足时会直接拒绝并给出 `incompatible-version`，而不是装完再崩。

## 工作方式

- 监听 `system-prompt/assemble` 瀑布，在 `next()` 之后改写；因此即使 persona 被复制或搬迁到别的段落名，改写仍然生效。
- 只处理 `agentPresets.composedPreset(agent.ctx) === 'claude-code'` 的装配；取不到预设绑定时退回按 persona 原文识别。
- 路由段是**契约完整的提示词段**：除 `name` / `text` / `interpolate` 外必须带有限数值 `order`（取 persona 的 `order` 加 1，persona 缺失时回落到出厂放置值）。DSH 会把每个装配段写进 `system/message` 的 `source.sections[]`，而会话日志只接受可无损 JSON 序列化的载荷；缺 `order` 会落成 `order: undefined`，整轮在首个请求前就以 `session event "system/message" carries non-JSON-serializable data` 失败。
- 补齐技能注册在每个 Claude Code 代理的 `agent.ctx` 上，随代理释放一起回收；插件卸载时统一清理。
- 浏览器半边通过 `window.__ModuleLoader__.load({ id, factory })` 把自己注册进 `settings.section`（id `claude-turbo`，label `Claude Turbo`，order 18）与 `settings.section.icon`（同 id 的「CT」字母标，Claude 橙色 `#d97757`）。
- 前置检查走 Host 的 `pluginInventory/list` 远程接口（浏览器侧 `ctx.inject(['remote.pluginInventory'], …)`）：先看 `agentPresets` 里有没有 `claude-code`，没有预设名册时退回看 Loader 行的模块 specifier（`dsh-claude-preset` 或它的子路径，绝不会把这个 `-turbo` 包自身算进去）。命中缺失才在 `shell.overlay` 里挂一次提醒，确认状态写回 `noticeAcknowledged`。
- `@deepseek-ai/schemastery` 不写成静态 import：`link:` 安装会把它解析成真实路径，从档案目录之外去找 `node_modules` 必然落空，模块在启动阶段就抛 `ERR_MODULE_NOT_FOUND`，插件行随之没有 Host fiber。`index.js` 因此先试裸 import（npm 安装走这条，和 Host 用同一份实例），失败后按 `import.meta.url`、`DSH_PROFILE_DIR`、当前目录、DSH 安装目录（`resources/app.asar/dsh`、`resources/app/dsh`）依次解析，再读清单里的 `exports['.'].import` / `module` / `main` 动态载入；全都落空时抛出写明包名、试过的根和 `pnpm install` 补救办法的错误。
- 不写预设包、不改 `dsh-claude-preset` 的任何文件。

## 发布

发布流程、Trusted Publishing 配置与常见问题见 [docs/PUBLISHING.md](docs/PUBLISHING.md)。

## 验证

```powershell
# 规则与技能文本的静态检查
node tests/selftest.mjs "$env:DSH_PROFILE_DIR\node_modules\dsh-claude-preset"

# apply() 的端到端模拟（需把 @deepseek-ai/schemastery 指到已安装包）
$env:TURBO_SCHEMA_DIR="$env:DSH_PROFILE_DIR\node_modules\@deepseek-ai\schemastery"
node --import ./tests/peer-loader.mjs tests/runtime.test.mjs "$env:DSH_PROFILE_DIR\node_modules\dsh-claude-preset"

# 浏览器半边的槽注册与面板渲染（含只读、加载中、摘要三种形态）
node tests/client.test.mjs

# 一次性「缺少前置插件」提醒：清单判读、注册条件、点击写入
node tests/notice.test.mjs

# link: 安装的加载回归：临时目录里造 junction 布局，不带测试 loader 直接 import
node tests/link-load.test.mjs

# 真实故障入口：经档案里的 junction 载入本插件（改完应打印 exports=Config,apply,inject,name）
node --input-type=module -e "import('file:///C:/Users/admin/.dsh/profiles/desktop/node_modules/dsh-claude-preset-turbo/index.js').then(m=>console.log('exports='+Object.keys(m)))"
```

`tests/` 内只依赖 Node 与已安装的 schemastery，不需要 pnpm 或构建步骤。

## 限制

- 规则匹配的是 `dsh-claude-preset@1.0.2`–`1.0.4` 未变的原文；预设升级后先跑 `/turbo check`（会报安装版本与基线哈希比对）。
- 补齐技能是运行时注册，不进 `skill-filesystem` 的磁盘目录，因此不会出现在 **插件 → 技能** 的文件列表里。
- 已开启的会话沿用启动时的插件版本；改配置后请在下一轮或新会话确认效果。
- 浏览器半边在进程启动时进入客户端模块图；新增或替换 `client.js` 需要重启 DSH 才会加载新的一代（Host 半边则随插件重挂即生效）。
- Host 半边加载失败时插件行会显示「启动失败」而没有任何提示词效果：`plugin_manager list_plugins` 里该行 `enabled: true` 但 `fiberPhase: null` 就是这种状态，`diagnostic` 会带出具体异常。`link:` 安装尤其容易踩到依赖解析这一类。
- 一次性提醒依赖 `pluginInventory` 远程接口：定制组合里没装 `dsh-host-plugin-inventory`、或页面不是以 owner 身份打开的部署，提醒会保持静默（其余功能不受影响）。
- 面板的渲染结果本次只做了离线渲染校验；它是浏览器产物，未经真实页面点击确认。
