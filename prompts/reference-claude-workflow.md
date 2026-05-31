Claude Code Workflow 和 Skills 功能说明（参考资料）

## Workflow（工作流工具）

Workflow 是 Claude Code 内置的**多 Agent 编排引擎**，用于自动化复杂的多步骤任务。

核心能力：
- 通过 JavaScript 脚本定义编排逻辑，支持 phase()、agent()、pipeline()、parallel() 等原语
- agent() 可以生成子 Agent，每个子 Agent 独立执行任务并返回结果
- pipeline(items, stage1, stage2, ...) 实现流水线处理，多阶段并发执行
- parallel() 实现并行障碍（所有任务完成后再继续）
- 支持结构化输出（schema 参数），子 Agent 的输出自动校验 JSON Schema
- 内置 token 预算管理（budget 对象），支持动态循环直到资源耗尽
- 支持工作流嵌套（workflow() 调用另一个工作流）
- 支持断点续传（resumeFromRunId）

典型应用场景：
- 代码审查：多个维度（安全、性能、可读性）并行审查
- 研究调研：多个子 Agent 从不同角度搜索和分析信息
- 代码迁移：发现 → 转换 → 验证的流水线处理
- Bug 发现：循环搜索直到发现足够多的问题

Workflow 完全在用户的 Claude Code 会话中运行，使用 session 内的 MCP 工具和权限。

## Skills（技能/斜杠命令）

Skills 是 Claude Code 的**斜杠命令系统**，用户可以通过 /命令名 触发预定义的技能。

核心特点：
- 用户通过 Skill 工具调用，传入 skill 名称和可选参数
- Skills 在 system-reminder 中声明可用列表
- 常见内置 Skills：/loop（循环执行）、/fast（切换快速模式）
- 支持自定义 Skills（通过插件或配置）
- Skills 本质上是预定义的 prompt 模板 + 工具调用逻辑

## Claude Opus 4.8

Claude Opus 4.8 是 Anthropic 的最新旗舰模型（2025年发布）：
- 支持 1M token 上下文窗口
- 在复杂推理、代码生成、多步任务中表现最强
- 支持 extended thinking（扩展思维）
- 是 Claude Code 的默认推荐模型
- Workflow 功能在 Opus 4.8 上效果最佳
