# 更新记录

## 1.0.3

对齐 `dsh-claude-preset@1.0.4`，并补上漂移哨兵与 3 条 prompt 残句规则；DSH 兼容下限抬到 `>0.3.0-rc.2`。

- **版本基线**：把「规则依据 1.0.2」更新为 1.0.2–1.0.4（`prompt-text.js` 在这三个版本逐字节一致），并新增 `PRESET_BASELINE`（已验证版本 1.0.4 + prompt 源哈希）。`/turbo check` 现在报告安装的 preset 版本、基线哈希比对结果与未命中规则汇总。
- **新增规则**（默认保留/不屏蔽，可在「Claude Turbo」页或 `/turbo rule <id> on` 打开）：`confirm-cost`、`confirm-by-default`、`denied-call-adjust`，来自默认屏蔽 4 条之外的同类残句。
- **改名即时生效**：`skillName` 变化在 `loader/volatile-update` 时对现存 Claude Code 代理重新注册，不再只影响新会话。
- **单一来源校验**：`tests/selftest.mjs` 交叉校验 `client.js` 的规则表与 `rules.js` 的 `DEFAULT_RULES`（id 顺序、默认值、quote/why 非空），并断言 preset 版本与 prompt 哈希等于基线。
- **漂移哨兵**：CI 增加每周定时 + 手动触发的 `dsh-claude-preset@latest` 任务，对最新版跑 selftest；最新版与基线不一致时任务变红提示复核。
- **兼容范围**：`engines.dsh` 从 `>=0.2.0 <0.4` 改为 `>0.3.0-rc.2`。
- **文档**：README / locale 中的规则数、计数显示、`engines.dsh` 与基线说明同步更新。
- **市场信息**：`market/catalog-entry.yml`、`market/index.json`、`locale/*.json` 与 `package.json` 的简介统一为用户给定的中文文案（中文简介后附对应英文译文）；新增根目录 `screenshots.json` 与 `docs/screenshots/01.png`，README 的「安装」小节上方使用同一张 Claude Turbo 设置页截图。
- **验证**：selftest、runtime、client、notice、link-load、release-workflow 全绿（对安装的 `dsh-claude-preset@1.0.4`）。

## 1.0.2

修正 1.0.1 中 addendum 章节的放置语义，并把「提示词段必须是契约完整对象」固化成回归断言。

- **症状（1.0.1 遗留）**：addendum 直接复用了锚点章节（`deployment:persona-prefix`）的 `order`
  （通常为 `0`）。宿主的装配流水线按 `a.order - b.order || compareNames(a.name, b.name)` 排序，
  两者同序时按名字的代码单元比较：`claude-turbo:addendum` 排在 `deployment:persona-prefix`
  之前。会话日志序列化失败的问题已解决，但路由段会跑到 persona 之前，与「紧跟在 persona 之后」
  的声明不符。
- **修复**：新增 `addendumOrder(persona)`，取 persona 的 `order` 加 1；persona 缺失或 `order`
  不是有限数值时回落到出厂放置值 `0`。返回值恒为有限数值，既满足持久化要求，也保证排序位置。
- **测试**：新增 4 条断言（`order` 有限、排在 persona 之后、能通过会话日志的 JSON 快照、
  persona 被改名或搬移时仍有限）。`tests/runtime.test.mjs` 的 mock 章节补上与宿主一致的
  `order`，使契约断言真正有判别力；组装计数断言改为从状态行读取，不再绑死用例顺序。
- **文档**：README「工作方式」补充提示词段契约说明——`order` 是必填的有限数值，不是可选项。
- **影响面**：仅影响 Claude Code 预设下 `addendum` 打开时的段落顺序；其余预设与其他插件不受影响。
- **验证**：`tests/selftest.mjs`、`tests/runtime.test.mjs`、`tests/client.test.mjs`、
  `tests/notice.test.mjs`、`tests/link-load.test.mjs` 全部通过；删除 `order` 的变异用例可被
  5 条断言拦截，把 `order` 改成排在 persona 之前的变异可被排序断言拦截。

## 1.0.1

修复在 DeepSeek Harness 0.3 下「选择 Claude Code 预设后整轮运行失败」的问题。

- **症状**：新建会话并选中 Claude Code 预设后，本轮直接失败，报
  `session event "system/message" carries non-JSON-serializable data`。
- **根因**：DSH 0.3.0-rc.2 起，每个会话事件都会按「无损 JSON」快照
  （`@deepseek-ai/dsh-session-store` 的 `snapshotAppend` → `snapshotJsonValue`），
  而 `undefined` 不是合法 JSON 值。`@deepseek-ai/dsh-system-prompt` 在组装系统消息时
  会无条件写入 `order: section.order`，于是章节记录里出现 `order: undefined`。
  本插件 1.0.0 追加的路由章节（addendum）只声明了 `name` / `text` / `interpolate`，
  没有 `order`，正好命中这条校验。0.2.x 用的是 `JSON.stringify`，undefined 属性会被丢掉，
  所以老版本看不出问题。
- **修复**：addendum 章节现在带上锚点章节（`deployment:persona-prefix`）的数值 `order`，
  取不到时回退为 `0`，并依靠稳定排序保持紧跟在锚点章节之后。
- **影响面**：仅在本插件被触发（会话预设为 `claude-code` 且 `addendum` 打开）时生效，
  其余预设与其他插件不受影响。
- **验证**：`node tests/selftest.mjs <dsh-claude-preset 包目录>` 全项通过；
  `node --check index.js` 通过；本地 link 安装实测新会话可正常运行。

## 1.0.0

首个公开版本：逐句开关 `dsh-claude-preset` 提示词中倾向拒答的句子，追加路由章节以按需加载
`claude-turbo-rigor` 技能，并提供独立的「Claude Turbo」设置页。