# Runbook：微信公众号文章自动生成与草稿保存

## 1. 项目已实现的功能

- **AI 文章生成** — 通过 DeepSeek 模型根据 topic + keywords 自动生成公众号文章
- **HTML 格式化** — Markdown → 微信公众号兼容 HTML（内联样式）
- **飞书文档存储** — 文章正文存入飞书文档
- **多维表格记录** — 文章元信息存入飞书 Bitable（标题、摘要、标签、字数、状态）
- **本地快照** — 文章 JSON 保存到 articles/<recordId>.json
- **飞书群通知** — 成功/失败自动发送到配置的飞书群
- **微信公众号草稿保存** — 通过 Puppeteer 自动化填写标题、正文、摘要、标签，保存为草稿
- **安全保护** — 黑名单拦截"群发/发布/发表"按钮，白名单仅允许"保存为草稿"

## 2. 生成文章并保存到飞书

```bash
node run.js --topic "AI在教育中的变革趋势" --keywords "个性化学习,智能辅导"
```

这条命令会：
1. 调用 DeepSeek 生成文章
2. 转换为微信公众号 HTML
3. 创建飞书文档，写入正文
4. 写入 Bitable 多维表格
5. 保存本地快照到 articles/<recordId>.json
6. 发送成功通知到飞书群

## 3. Dry-run 模式（仅生成不存储）

```bash
node run.js --topic "测试主题" --dry-run
```

仅生成文章并打印预览，不写飞书、不写 Bitable、不发通知。

## 4. 根据 record-id 保存公众号草稿

```bash
node publish.js --record-id recvl6PTWNPi2C
```

前提：必须先运行过 `node run.js` 生成文章，本地快照存在。

会打开 Chrome 浏览器窗口，自动完成：
- 登录公众号后台（如 Cookie 有效则免扫码）
- 打开图文编辑页
- 填写标题、正文、摘要、标签
- 跳过"发表"按钮，点击"保存为草稿"

## 5. 一键生成并保存公众号草稿

```bash
node run.js --topic "远程办公的未来趋势" --keywords "远程办公,效率工具" --publish
```

等于 run.js 生成文章 + 自动调用 publish 保存公众号草稿。

## 6. 查看最近文章 / 待发布列表

```bash
node run.js --list          # 查看最近生成的 20 篇文章
node publish.js --list      # 查看待审核/待发布的文章
```

## 7. 首次使用（扫码登录）

```bash
node publish.js --login
```

打开 Chrome，扫码登录公众号后台。Cookie 会在浏览器关闭前自动保存到 `.wechat-cookies.json`。后续使用无需再次扫码。

## 8. 已知限制

| 限制 | 说明 | 影响 |
|------|------|------|
| 无封面图 | 文章没图片时，封面图区域为空 | 需手动在公众号后台补充封面图 |
| 原创声明 | 选择器待适配微信后台 UI 变更 | 不会自动开启原创声明 |
| 赞赏 | 需公众号开通赞赏功能 | 未开通时跳过，不影响流程 |
| 广告设置 | ElementHandle 兼容性问题 | 跳过，不影响草稿保存 |
| 禁止发布 | 安全策略：只允许保存草稿 | 绝对不会误点群发/发布/发表 |
| Cookie 有效期 | 不确定，过期需重新 `--login` | 报登录错误时重新扫码即可 |

## 9. 常见错误处理

### 公众号未登录

**现象：** 浏览器打开后停留在登录页，日志显示登录超时。

**解决：**
```bash
node publish.js --login
```
手动扫码完成登录，Cookie 会自动保存。

### 找不到本地快照

**现象：** `找不到文章正文 HTML (recordId: xxx)`

**原因：** 本地 articles/<recordId>.json 不存在。

**解决：** 先运行 `node run.js --topic "xxx"` 生成文章，这会自动保存本地快照。

### 保存草稿按钮找不到

**现象：** 日志显示"未找到安全的保存草稿按钮"

**可能原因：**
1. 页面未完全加载 — 等待 3s 后重试
2. 微信后台 UI 变更，按钮文本变化 — 检查 debug/ 目录截图确认
3. 已进入非编辑页面 — 重新运行 `node publish.js --record-id xxx`

### Claude Code 模型不可用

**现象：** 在使用 Claude Code 辅助开发时报模型错误。

**解决：** 本项目的文章生成使用的是 DeepSeek（通过 `.env` 配置），不依赖 Claude API。确保 `DEEPSEEK_API_KEY` 在 `.env` 中配置正确。

## 10. 日常使用流程（最安全）

```bash
# 第 1 步：只生成，先不碰公众号
node run.js --topic "你的主题" --keywords "关键词"

# 第 2 步：预览文章质量
# 打开控制台输出的飞书文档链接，检查文章内容是否满意

# 第 3 步：如果满意，手动推送到公众号草稿
node publish.js --record-id <上一步输出的 recordId>

# 第 4 步：登录公众号后台检查草稿，确认无误
# 手动补充封面图（如需要）
# 手动确认是否发布（安全策略：不自动发布）
```

**不推荐直接使用 `--publish` 参数**，两步分离可以让你在保存草稿前人工审核文章质量。

## 11. 诊断工具

```bash
# 调试截图保存在 debug/ 目录
# wechat-01-editor-loaded.png  — 编辑器加载后
# wechat-02-title-filled.png   — 标题填写后
# wechat-03-content-filled.png — 正文填写后
# wechat-04-before-save.png    — 保存草稿前

# 选择器诊断输出在日志中（articles.log）
# ✓ 表示选择器有效，✗ 表示已失效
```
