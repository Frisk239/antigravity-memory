<div align="center">

# antigravity-memory

**面向 Google Antigravity 的纯 Node.js 项目级 Markdown 长期记忆、Auto-Dream 睡眠整理与原生设置面板插件**

[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e?labelColor=black&style=flat-square)](LICENSE)
![](https://img.shields.io/badge/node-%3E%3D20-38bdf8?labelColor=black&style=flat-square)
![](https://img.shields.io/badge/runtime%20deps-0-c4f042?labelColor=black&style=flat-square)
![](https://img.shields.io/badge/storage-100%25%20按项目物理隔离%20Markdown-ff80eb?labelColor=black&style=flat-square)

</div>

> **设计灵感与致谢**
> 本项目为面向 **Google Antigravity** 打造的零依赖纯 Node.js 记忆插件，架构深度借鉴了 [**zai-org/ZCode**](https://github.com/zai-org/ZCode) 的 Memory v4（扁平按项目物理隔离 Markdown、200 行/25KB `MEMORY.md` 索引与 4 阶段 Dream 整理）以及 [**tigerless-labs/agent-memory**](https://github.com/tigerless-labs/agent-memory)（MIT 协议，纯文件即真相与零 API Key 宿主推理理念）。核心设计归功于两个优秀开源项目。

---

## 一键安装

### 前置要求
- **Node.js >= 20**（零第三方 npm 依赖、无需 Python / SQLite）
- 已安装并登录 **Google Antigravity**（`agy --version` 可用）
- 如需在设置弹窗内显示「记忆管理」面板，请确保 Antigravity 以 `--remote-debugging-port=0` 启动（与 Obsidian Prism 相同；不开启该参数时，记忆钩子与后台提取 / Dream 仍照常完整工作）

### 方式 A：单行命令直接安装（推荐，无需手动克隆）

**Windows（PowerShell）：**

```powershell
irm https://raw.githubusercontent.com/Frisk239/antigravity-memory/main/scripts/install.ps1 | iex
```

**macOS / Linux：**

```bash
curl -fsSL https://raw.githubusercontent.com/Frisk239/antigravity-memory/main/scripts/install.sh | bash
```

**跨平台 `npx`（Windows / macOS / Linux 通用）：**

```bash
npx -y github:Frisk239/antigravity-memory
```

> **更新与卸载**：再次执行上述任意一条安装命令即可原地无损更新（**不会**删除 `~/.antigravity-memory` 中的已有记忆）。如需卸载插件本体：
> ```bash
> npx -y github:Frisk239/antigravity-memory --uninstall
> ```

### 方式 B：从源码克隆安装（适合二次开发）

```bash
git clone https://github.com/Frisk239/antigravity-memory.git
cd antigravity-memory
npm run install:plugin
```

安装程序会自动完成：
1. 将插件部署到 `~/.gemini/config/plugins/agent-memory/`（含 `plugin.json`、`hooks.json`、`assets/`、`skills/`、`sidecars/memory_ui/`）；
2. 调用 `agy plugin validate --strict` 严格校验并通过 `agy plugin enable agent-memory` 启用；
3. 初始化 `~/.antigravity-memory/projects/` 目录。

安装完成后重启 Antigravity，打开 **设置 → 记忆管理**（位于「浏览器」下方）即可使用。

---

## 核心特性

1. **100% 按项目物理隔离（零跨项目串味）**
   - 严格对齐 Antigravity 左侧「项目列表」，按工作区根路径生成独立目录（Git 仓库自动向上对齐到 `.git` 根目录；无 `.git` 的普通文件夹按工作区自身路径独立建档）：
     ```text
     ~/.antigravity-memory/
     ├── config.json                                 # 开关、模型/思考强度、Dream 门控参数
     ├── registry.json                               # 项目名 ↔ 完整本地工作区路径
     └── projects/
         ├── <项目名>-<16位路径哈希>/
         │   ├── memory/                             # MEMORY.md（≤200行/25KB）+ 扁平 <topic>.md
         │   ├── .state/                             # 提取水位线、增量字节偏移、合并队列、Dream 状态与活动日志
         │   └── .history/                           # 每次 Dream 修改前的自动快照（保留最近 10 次）
         └── _unassigned/                            # 无工作区会话单独隔离，绝不混入正式项目
     ```
   - 不设全局记忆层，打开哪个项目就只读写并注入该项目的 `MEMORY.md`。

2. **零外部依赖、增量 O(delta) 扫描、保护 Prompt Cache**
   - **纯 Node.js（零 Python、零 SQLite、零 npm 第三方依赖）**：`PreInvocation` 钩子采用增量字节偏移扫描（仅读取日志尾部新增字节），99.9% 的常规轮次直接返回 `{}`，**完全不破坏 Prompt Cache**。
   - **`/compact` 后自动无损重注**：检测到 `transcript.jsonl` 新出现 `SYSTEM CHECKPOINT`（压缩点）时，立即重新注入当前项目的 `MEMORY.md` 并触发一次保底增量提取。
   - **免审直读原文**：Agent 看到 `MEMORY.md` 索引后，直接用 Antigravity 内置免审的 `read_file` 打开对应 `.md` 文件，比外部 CLI / MCP 更快更省额度。

3. **高可靠后台增量提取 + 4 阶段 Auto-Dream 睡眠整理**
   - `Stop` 钩子在回合结束后无窗异步运行增量提取（只喂干净的用户输入与助手最终回复，过滤工具输出与内部 thinking）；内置**智能攒批门控**（短闲聊不空跑、水位不丢，遇到显式“记住/规范/偏好”或 `/compact` 立即直通，省下 60%–80% 后台配额）。
   - **合并防覆写**：提取时自动把已有记忆正文（≤16KB 预算）喂给模型，更新老文件时合并保留旧事实不丢失；同时内置 **并发合并队列**（`.state/extract.pending`）与 **直写防重守卫**。
   - 满足门控（默认 24 小时且新增 ≥5 个会话，可在设置页自定义）后自动执行 4 阶段 Dream（Orient → Gather → Consolidate → Prune & Index），带字符预算护栏（单文件 6,000 / 总量 80,000 字符），自动合并去重、把相对日期转为绝对日期、与项目 `AGENTS.md` 对账；改动前自动在 `.history/` 留快照，支持一键回滚。
   - 不强制翻译语言，自动匹配对话自然语言；`worker.log` 超过 128KB 自动轮转保留最近 200 条。

4. **内置原生风格「记忆管理」设置面板 + 动态联动选模**
   - 通过 Antigravity 原生插件 `sidecar.json` 托管轻量本地回环服务（`127.0.0.1` 随机端口 + 每会话随机 Token），在 Antigravity **「设置 → 浏览器下方」**挂载 **「记忆管理」** 页面（零修改 `app.asar`，与 Obsidian Prism 独立命名空间无冲突共存，支持内容哈希自动热更新）。
   - 动态解析 `agy models` 生成 **「模型系列 + 思考强度」双联动 Popover 下拉菜单**（绝不写死模型名），支持为 Dream 整理单独指定模型；支持切换工作区、自动识别并清理本地已删除的失效项目、搜索、查看/编辑/新建/删除记忆文件、打开目录、一键 Dream、快照回滚与可折叠「后台活动日志」（含压缩重注 `compact-reinject` 可视记录）。

---

## 常用命令与开发测试

```bash
npm test                     # 运行全部 Node 单元与 Sidecar API 集成测试
npm run status               # 查看当前插件安装状态与记忆目录路径
npm run install:plugin       # 重新同步部署并严格校验插件（支持运行中原地更新）
npm run uninstall:plugin     # 停用并卸载插件（保留 ~/.antigravity-memory 中的记忆文件）
```

架构术语表与关键决策记录见：[GLOSSARY.md](GLOSSARY.md) 与 [docs/adr/](docs/adr/)。

## License

[MIT License](LICENSE)
