# 项目状态

## 项目路径
D:\wechat-article-gen

## 项目目标
自动生成微信公众号文章，保存到飞书文档和飞书多维表格，并自动保存到微信公众号草稿箱。

## 核心流程状态：已跑通

端到端流程已验证通过（2026-05-30 22:31，耗时 55.1s）：

- **AI 文章生成** ✓ — DeepSeek 根据 topic + keywords 自动生成
- **飞书文档** ✓ — 文章正文自动写入飞书文档
- **多维表格** ✓ — 标题、摘要、标签、字数、状态自动写入 Bitable
- **飞书群通知** ✓ — 成功/失败自动通知
- **公众号草稿保存** ✓ — 浏览器自动填写并保存为草稿（2026-05-31 修复并验证通过）
  - 标题：`#title` contenteditable div，通过 page.evaluate() 填入
  - 正文：`#ueditor_0` iframe，通过 contentFrame.evaluate() 写入
  - 摘要：`textarea[name="digest"]`，正常填入
  - 标签：自动匹配并设置
  - **已修复并验证**：长文本保存失败时误报成功、草稿列表验证 Unicode 匹配失败、toast 捕获模板文本误判
- **安全保护** ✓ — 黑名单拦截"群发/发布/发表"，白名单仅点击"保存为草稿"

## 已知架构
- run.js：文章生成主流程（含 --publish 一键到草稿）
- publish.js：独立公众号草稿保存入口
- src/generator.js：DeepSeek 文章生成
- src/formatter.js：Markdown 转微信公众号 HTML
- src/storage.js：飞书文档、Bitable、本地文章快照
- src/wechat-browser.js：微信公众号后台浏览器自动化
- src/precheck.js：发布前预检查
- src/notifier.js：飞书群通知
- src/logger.js：日志
- run-scheduled.js：定时任务入口

## 本地文章快照
- articles/<recordId>.json — run.js 生成后自动保存，publish.js 从中读取
- 当前有 3 个快照文件

## 剩余问题（低优先级，不阻塞核心流程）

| 问题 | 说明 |
|------|------|
| 原创声明 | 选择器需要适配微信后台最新 UI |
| 赞赏设置 | 选择器需要适配，且需公众号开通赞赏功能 |
| 广告设置 | ElementHandle 兼容性问题 |
| 封面图 | 文章无图片时无法自动设置封面，需手动补充 |

## 已修复问题

| 日期 | 问题 | 修复 |
|------|------|------|
| 2026-05-31 | 长文本保存失败但误报成功到草稿箱 | saveDraft() 增加：URL 对比检测、长文本错误关键词、对话框监听、toast 扩展、草稿列表验证增强 |
| 2026-05-31 | verifyDraftSaved 因 Unicode 差异无法匹配已保存的标题 | 增加 NFC 归一化 + 去标点模糊匹配；toast+URL 组合确认时直接返回成功 |

## 安全原则（不可妥协）
- 只允许保存草稿
- 禁止群发、发布、发表
- 任何无法确认的按钮都必须跳过并警告

## 文档
- RUNBOOK.md：完整使用手册
- NEXT_STEPS.md：后续低优先级任务
