<div align="center">

# antigravity-memory

**面向 Google Antigravity 的本地优先 Markdown 长期记忆与 Auto-Dream（睡眠整理）插件**

[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?labelColor=black&style=flat-square)](LICENSE)
![](https://img.shields.io/badge/python-3.12+-ffcb47?labelColor=black&style=flat-square)
![](https://img.shields.io/badge/hosts-Antigravity%20%7C%20Claude%20Code%20%7C%20Codex%20%7C%20Muse%20Code-ff80eb?labelColor=black&style=flat-square)
![](https://img.shields.io/badge/dependencies-零%20API%20Key-c4f042?labelColor=black&style=flat-square)

</div>

> **项目来源说明**
> 本项目源自优秀开源项目 [**tigerless-labs/agent-memory**](https://github.com/tigerless-labs/agent-memory)（MIT 协议）。我们在原项目核心引擎的基础上，专门完成了 **Google Antigravity 原生宿主适配**（支持 Antigravity 插件规范、`hooks.json` 生命周期、`transcript.jsonl` 解析、`agy` 无头后台推理与 Windows 路径兼容），同时完整保留了原项目对 Claude Code、Codex CLI、Muse Code 等多宿主的支持。核心架构与记忆运行时均归功于原作者团队。

---

## 它解决什么问题？

普通的 AI 编程助手一旦关闭会话，就会忘掉上次聊过的项目背景、技术决策和踩过的坑；而传统的向量库/RAG 记忆插件往往需要在每轮回答前塞入大量检索文本，不仅拖慢首字响应（TTFT），还会破坏模型的 **Prompt Cache（提示词缓存）**。

**antigravity-memory** 采用类似 **Claude Code Auto-Dream** 的「前台零阻塞 + 后台睡眠整理」架构：

- **前台极快、保护 Prompt Cache**：只在 `SessionStart` 一次性静态注入极短的 `MEMORY.md` 单行索引（后续轮次 100% 命中缓存）；真正需要细节时，Agent 按 `索引 → 大纲/摘要 → 全文 → 原始对话` 逐级按需读取，**绝不在每轮回答前硬塞大段文本**。
- **后台自动蒸馏 + Auto-Dream 睡眠整理**：`Stop` 钩子在回合结束时毫秒级捕获增量对话，交给**后台无窗分离进程**异步蒸馏并定期执行 Dream 整理（合并、去重、按时间线替代旧结论；删除操作仅生成提议等待人工确认，防止误删）。
- **纯 Markdown 是唯一事实源**：所有记忆都是磁盘上可读可改、可进 Git 的普通 `.md` 文件，SQLite/FTS5 只是随时可删可重建的本地缓存。
- **零额外 API Key、零常驻服务**：后台蒸馏与 Dream 整理直接复用本机已登录的 `agy` CLI（默认使用 `gemini-4-neon-low`，并通过 `stream-json` 标准输入传参，避免 Windows 命令行长度上限），无需单独购买 API Key，也无需常驻运行后端数据库服务。

---

## 一、Google Antigravity 快速安装指南

### 前置要求

- **Python 3.12+** 与 [**uv**](https://docs.astral.sh/uv/)
- 本机已安装并登录 **Google Antigravity**（确保 `agy --version` 可在终端正常运行）

### 第 1 步：克隆仓库并同步依赖

```bash
git clone https://github.com/Frisk239/antigravity-memory.git
cd antigravity-memory
uv sync --extra mcp --extra cjk --extra executor
```

> 说明：`--extra cjk` 会自动安装 `jieba` 中文分词支持；`--extra executor` 包含后台推理执行器。

### 第 2 步：一键安装并配置 Antigravity 插件

**Windows（PowerShell）：**

```powershell
# 如果你的网络环境需要代理访问 Google 服务，先设置代理变量（按实际端口修改）
# $env:HTTP_PROXY = "http://127.0.0.1:7890"
# $env:HTTPS_PROXY = "http://127.0.0.1:7890"
# $env:NO_PROXY = "localhost,127.0.0.1,::1"

uv run mem setup --host antigravity
```

**macOS / Linux：**

```bash
uv run mem setup --host antigravity
```

该命令会自动完成以下全部工作：
1. 探测本机 `agy` CLI 并初始化本地 Markdown 记忆库（默认位于 `~/agent-memory-store`）；
2. 在 `~/.gemini/config/plugins/agent-memory/` 自动生成标准 Antigravity 插件包（`plugin.json`、`hooks.json`、`skills/agent-memory/SKILL.md`）；
3. 自动执行实时双通道探活（Write 蒸馏通道 + Manage Dream 通道），看到 **`status: READY`** 即表示全部就绪。

> 若希望同时注册 MCP 工具（非必需，Agent 默认直接走 CLI 即可），可附加 `--mcp` 参数：`uv run mem setup --host antigravity --mcp`。
> 若希望自定义记忆库路径，可在运行前设置环境变量 `AGENT_MEMORY_STORE=/你的绝对路径`。

### 第 3 步：用 Antigravity CLI 校验并启用插件

```bash
agy plugin validate --strict ~/.gemini/config/plugins/agent-memory
agy plugin enable agent-memory
```

看到 `✔ Validation passed` 后，在 **Antigravity Desktop / IDE** 侧边栏打开 **Customizations → Installed**，确认 **Agent Memory** 已处于启用状态，然后**新开一个会话**即可自动生效。

### 第 4 步：将 `mem` 加入全局 PATH（推荐）

为了让 Antigravity（以及 ZCode / MiniMax Code / Codex 等其他终端工具）在任意项目目录下都能直接运行 `mem recall` / `mem read`：

- **Windows（PowerShell）**：在 `~/.local/bin`（或任意已在 `PATH` 中的目录）创建 `mem.cmd`（将路径替换为你的实际克隆目录）：
  ```powershell
  New-Item -ItemType Directory -Force "$HOME\.local\bin" | Out-Null
  "@echo off`r`n`"E:\code\agent-memory\.venv\Scripts\mem.exe`" %*`r`n" | Set-Content "$HOME\.local\bin\mem.cmd" -Encoding ASCII
  ```
- **macOS / Linux**：
  ```bash
  export PATH="$PWD/.venv/bin:$PATH"
  ```

### 第 5 步：开启中文分词（强烈建议中文用户配置）

打开记忆库配置文件 `~/agent-memory-store/config.toml`，在 `[index]` 下开启 `cjk` 分词（默认已随 `--extra cjk` 装好 `jieba`）：

```toml
[index]
tokenizer = "cjk"
```

保存后执行一次索引重建：

```bash
mem rebuild
```

---

## 二、Antigravity 原生适配做了哪些事？

相比原版 `tigerless-labs/agent-memory`，本仓库新增了以下原生 Antigravity 适配：

1. **Antigravity 插件标准打包**（`setup.py` / `doctor.py`）：
   - `mem setup --host antigravity` 自动在 `~/.gemini/config/plugins/agent-memory/` 生成符合 `agy plugin validate --strict` 校验标准的 `plugin.json`、`hooks.json` 与 `skills/agent-memory/SKILL.md`。
2. **Antigravity 生命周期 Hook 协议适配**（`moments.py` / `hook_entry.py`）：
   - 自动适配 Antigravity 的 camelCase 事件载荷（`hookEventName`、`conversationId`、`transcriptPath`）；
   - `SessionStart` 按 Antigravity 规范返回 `injectSteps`，无内容时安全返回 `{}`；
   - `Stop` 钩子快速记录增量并拉起后台无窗 worker 后立即返回 `{}`，不卡住对话结束。
3. **Antigravity 会话日志解析器**（`antigravity_session.py`）：
   - 解析 `~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript.jsonl`，只提取用户显式输入（剥离 `<USER_REQUEST>` 与元数据标签）与模型最终回复，自动过滤工具大段输出与内部 thinking。
4. **`agy` 无头后台推理方言**（`hosts.py`）：
   - 新增 `AntigravityDialect`，通过 `agy --input-format stream-json --output-format stream-json --disable-slash-commands --model gemini-4-neon-low --print=` 经标准输入执行单轮无头蒸馏与 Dream 整理，彻底规避 Windows 32KB 命令行长度限制，零递归、零额外 API Key；同时修复了 Windows 下 `PATH` 拼接分隔符问题。

---

## 三、核心架构与设计理念（源自原项目）

### 两条路线，同一份存储

AI Agent 记忆长期分裂为两条路线：一条是**检索数据库**（向量、图谱、排序管线），查得准但像黑盒，用户看不见也迁不走；另一条是**纯文件系统**（直接放 Markdown 给 Agent `ls`/`grep`），透明免费但规模一大就检索困难。

`agent-memory` 将两者合二为一：**底层是磁盘上直接可读可改的 Markdown 目录树，旁边配一个随时可删可重建的本地 SQLite FTS5/BM25 索引**。查询路径不调大模型、不走网络，本地毫秒级返回文件路径。

### 按路径召回，按层级按需读取

召回不会把大段原文直接贴进上下文，而是先返回 **L0 列表**（一句话摘要、文件路径、锚点、相关性分数），由 Agent 按任务需要决定读多深：

```bash
mem recall "为什么用文件而不是数据库"            # L0 索引列表（默认 8 条）
mem recall "为什么用文件而不是数据库" --limit 20  # 扩大候选数量
mem read <name> --level outline                  # 只读标题大纲（也支持 abstract / full）
mem context "为什么用文件而不是数据库"           # 一次调用返回列表并展开最相关的几条
mem trace <name>                                 # 溯源查看引用的原始历史对话片段
```

`索引行 → 摘要 → 大纲 → 全文 → 原始对话`：每一级成本递增一个数量级，Agent 随时可以在够用的层级停下。

### 五大设计承诺

1. **三条读路径互补**：会话启动确定性注入 `MEMORY.md`；本地 FTS5/BM25 排序检索（可选融合向量检索）；兜底直接 `ls`/`grep` 目录树，文件 frontmatter 里的 `links` 即可构成轻量关系网。
2. **写入不靠“求 AI 记得写”**：在会话边界自动触发后台蒸馏，不阻塞前台任务；原始轨迹先归档再蒸馏，绝不因某次蒸馏漏抽而丢失信息。
3. **文件即真相，索引皆缓存**：执行 `rm -rf ~/agent-memory-store/.index && mem rebuild` 零知识损失，随时可 Git 备份与迁移。
4. **真正的独立管理层（Auto-Dream）**：按自身节拍在后台做睡眠整理——自动新增、合并、按时间线替代旧事实（`recall --as-of` 可查任意历史时间点）；**删除操作绝不擅自执行**，只生成提议等待你确认。
5. **零内置 LLM 客户端与账单**：不绑定外部 API Key，直接借用宿主 CLI 自身推理能力。

---

## 四、本地存储结构

记忆库默认位于 `~/agent-memory-store`（可通过环境变量 `AGENT_MEMORY_STORE` 修改）：

```text
$AGENT_MEMORY_STORE/
├── MEMORY.md              根索引（每条记忆一行）—— 唯一常驻注入的前缀内容
├── config.toml            所有可调参数配置
├── schemas/               各类记忆的字段与分组规则
├── decision/              按 <类型>/<分组>/<名称>.md 存放的纯 Markdown 记忆文件
│   └── agent-memory/        …/markdown-files-are-the-single-source-of-truth.md
├── archive/               只追加归档（默认不进入日常召回）
│   ├── provenance/        蒸馏证据链（永久保留）
│   └── sessions/          原始会话副本（防止宿主清理旧日志）
├── dream-reports/         每次睡眠整理的战报（变更明细、待确认提议、证据指针）
├── .index/                可完全重建的缓存（内容哈希清单、FTS5 索引、访问日志）
└── .state/                运行态状态（蒸馏水位线、写入锁、hooks.log）
```

---

## 五、日常常用命令

### 记忆读写与维护

```bash
mem init                                  # 初始化记忆库
mem doctor --host antigravity             # 体检（检查 CLI、存储、Hook、Skill 与双通道推理）
mem record --type decision --field project=my-app \
  --abstract "统一使用 pnpm 管理依赖" \
  --body "避免 lockfile 冲突。"           # 手动记录一条记忆
mem correct <name>                        # 修正已有记忆
mem supersede <old> <new>                 # 用新记忆替代旧记忆（保留历史链）
mem merge <first> <second> --abstract ... # 原子合并两条记忆
mem delete <name>                         # 标记记忆失效（保留溯源记录）
```

### Auto-Dream（睡眠整理）与后台任务队列

```bash
mem dream-status          # 查看后台自动做梦状态、已覆盖会话数与最近报告
mem sleep                 # 立即手动触发一次睡眠整理
mem sleep --if-due        # 仅在满足时间/会话数阈值时执行整理
mem proposals             # 查看后台 Dream 提议删除/合并的待确认条目
mem decide <id> --accept  # 批准某条提议（拒绝用 --reject）

mem jobs list             # 查看后台蒸馏任务队列（queued / running / failed / dead）
mem jobs show <id> --trace # 查看某次后台任务的脱敏执行轨迹
mem distill --drain       # 立即排空所有待处理的蒸馏任务
```

### 可选：开启本地中文向量融合检索

默认 BM25 + `jieba` 中文分词已极快（毫秒级，且在中文测试集上准确率极高）。如果你还希望支持“完全不同用词的中文语义联想”，可以安装可选向量依赖：

```bash
uv sync --extra vector --extra cjk
```

并在 `~/agent-memory-store/config.toml` 中开启：

```toml
[index]
tokenizer = "cjk"
vector_enabled = true
vector_model = "BAAI/bge-small-zh-v1.5"
```

修改后执行 `mem rebuild` 重建索引即可。

### 多宿主共享同一份记忆库

本仓库同样完整保留了原项目的多宿主支持，**Antigravity、Claude Code、Codex CLI、Muse Code**（以及任何能执行 `mem` 命令的工具如 ZCode、MiniMax Code）均可共享同一个 `~/agent-memory-store`：

```bash
mem setup --host antigravity
mem setup --host claude-code
mem setup --host codex
mem setup --host muse-code --provider openrouter
```

---

## 六、开发与测试

```bash
uv run pytest -q && uv run ruff check . && uv run mypy
```

Antigravity 适配器的专项单元测试位于 [tests/unit/test_antigravity_adapter.py](tests/unit/test_antigravity_adapter.py)。

---

## 致谢与开源协议

- 上游原项目：[**tigerless-labs/agent-memory**](https://github.com/tigerless-labs/agent-memory)
- 本仓库遵循与上游一致的 [**MIT License**](LICENSE)。
