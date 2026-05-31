# WeChat Article Generator

微信公众号文章自动化工作流：AI 生成 → 飞书存储 → 公众号草稿保存。

## 功能特性

- **AI 文章生成** — 根据主题和关键词，调用 DeepSeek 自动生成公众号风格文章
- **飞书文档存储** — 文章正文自动写入飞书文档
- **多维表格管理** — 标题、摘要、标签、字数、状态自动写入飞书 Bitable
- **飞书群通知** — 成功/失败自动发送到飞书群
- **公众号草稿保存** — 通过浏览器自动化填写标题、正文、摘要、标签，保存为草稿
- **安全保护** — 黑名单拦截"群发/发布/发表"，只允许保存草稿

## 项目架构

```
wechat-article-gen/
├── run.js                 # 文章生成主流程（含 --publish 一键到草稿）
├── publish.js             # 独立公众号草稿保存入口
├── run-scheduled.js       # 定时任务入口
├── config.json            # 项目配置（LLM 参数、主题队列）
├── prompts/
│   ├── system.txt         # LLM 系统 prompt
│   ├── article-template.txt  # 文章结构模板
│   └── style-guide.txt    # 写作风格指南
├── src/
│   ├── generator.js       # DeepSeek 文章生成
│   ├── formatter.js       # Markdown → 微信公众号 HTML
│   ├── storage.js         # 飞书文档、Bitable、本地快照
│   ├── wechat-browser.js  # 微信公众号后台浏览器自动化
│   ├── wechat.js          # 微信公众号 API 封装
│   ├── precheck.js        # 发布前预检查
│   ├── notifier.js        # 飞书群通知
│   └── logger.js          # 日志
├── scripts/
│   └── setup-bitable.js   # 飞书 Bitable 初始化脚本
└── articles/              # 本地文章快照（git 忽略）
```

## 快速开始

### 1. 安装依赖

```bash
npm install
```

### 2. 配置环境变量

```bash
cp .env.example .env
```

编辑 `.env`，填入：
- 飞书 App ID 和 App Secret
- DeepSeek API Key
- 飞书 Bitable App Token 和 Table ID
- 飞书群 Chat ID

### 3. 初始化飞书 Bitable

```bash
node scripts/setup-bitable.js
```

### 4. 登录微信公众号

```bash
node publish.js --login
```

浏览器会打开公众号后台，扫码登录后 Cookie 自动保存。

### 5. 生成文章

```bash
# 仅生成，不写入飞书（测试用）
node run.js --topic "AI在教育中的变革" --keywords "个性化学习,智能辅导" --dry-run

# 生成并保存到飞书
node run.js --topic "AI在教育中的变革" --keywords "个性化学习,智能辅导"

# 生成并一键保存到公众号草稿箱
node run.js --topic "AI在教育中的变革" --keywords "个性化学习,智能辅导" --publish
```

### 6. 单独保存公众号草稿

```bash
node publish.js --record-id <record-id>
```

## 安全说明

**本项目默认只保存微信公众号草稿，不自动群发、不自动发布。**

安全措施：
- 黑名单拦截"群发""发布""发表""推送""发送"等按钮
- 白名单仅允许点击"保存为草稿""保存草稿""仅保存"
- 无法确认的按钮一律跳过并警告
- 无法确认的发布动作必须停止并提示人工确认

## 已知限制

| 限制 | 说明 |
|------|------|
| 封面图 | 文章无图片时需手动补充封面图 |
| 原创声明 | 选择器需适配微信后台最新 UI |
| 赞赏 | 需公众号开通赞赏功能 |
| Cookie 有效期 | 过期需重新 `--login` 扫码 |

## 环境变量说明

| 变量 | 说明 |
|------|------|
| `FEISHU_APP_ID` | 飞书应用 App ID |
| `FEISHU_APP_SECRET` | 飞书应用 App Secret |
| `DEEPSEEK_API_KEY` | DeepSeek API Key |
| `DEEPSEEK_BASE_URL` | DeepSeek API 地址 |
| `DEEPSEEK_MODEL` | 使用的模型名称 |
| `FEISHU_BITABLE_APP_TOKEN` | 飞书 Bitable App Token |
| `FEISHU_BITABLE_TABLE_ID` | 飞书 Bitable Table ID |
| `FEISHU_CHAT_ID` | 飞书通知群 Chat ID |

## License

MIT
