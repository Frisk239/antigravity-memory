---
name: agent-memory
description: Per-project Markdown long-term memory for Antigravity. Read linked topic files from the injected MEMORY.md index directly via read_file when historical project decisions, preferences, or constraints are relevant.
---

# Antigravity Project Memory

This project has an isolated, flat Markdown memory directory injected at session start (and re-injected after `/compact`) via `MEMORY.md`.

## How to Use Project Memory

1. **Check the injected `MEMORY.md` index first.** Every line links to a topic file inside the project's `memory/` directory (`- [type] [Title](file.md) (YYYY-MM-DD) — hook`).
2. **Read full details before acting when relevant.** Whenever the current task matches a `[project]` / `[reference]` entry or touches an applicable `[feedback]` / `[user]` rule, open `<memoryDir>/<file.md>` directly using the built-in `read_file` tool (zero safety-check overhead, ~7 ms). Skip unrelated entries.
3. **Verify before trusting.** Memories are point-in-time snapshots (dated in parentheses). Always verify remembered paths, configs, or behaviors against the current workspace before acting on them.
4. **Do not cross projects.** Never read or copy memories from another project's folder into this workspace.
5. **Background Extraction & Auto-Dream are automatic.** When a session finishes, durable facts (`user`, `feedback`, `project`, `reference`) are extracted asynchronously (with merge-safe updates and smart batching) and periodically consolidated via 4-phase Dream passes.
6. **Explicit user requests to remember/forget.** If the user explicitly asks to remember or forget a project fact right now, you may directly edit/create the relevant `.md` file inside `<memoryDir>` (using frontmatter `name`, `description`, `type`) and keep `MEMORY.md` concise (< 200 lines).
