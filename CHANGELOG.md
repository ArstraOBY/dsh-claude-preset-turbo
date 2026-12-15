# 更新记录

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