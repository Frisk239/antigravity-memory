---
name: agent-memory
description: Per-project Markdown long-term memory for Antigravity. Read linked topic files from the injected MEMORY.md index directly via read_file when historical project decisions, preferences, or constraints are relevant.
---

# Antigravity Project Memory

This project has an isolated, flat Markdown memory directory injected at session start (and re-injected after `/compact`) via `MEMORY.md`.

## How to Use Project Memory

1. **Check the injected `MEMORY.md` index first.** Every line links to a topic file inside the project's `memory/` directory (`- [Title](file.md) — hook`).
2. **Read full details directly with `read_file`.** When an index entry looks relevant, open `<memoryDir>/<file.md>` directly using the built-in `read_file` tool (zero safety-check overhead, ~7 ms).
3. **Do not cross projects.** Never read or copy memories from another project's folder into this workspace.
4. **Background Extraction & Auto-Dream are automatic.** When a session finishes, durable facts (`user`, `feedback`, `project`, `reference`) are extracted asynchronously and periodically consolidated via 4-phase Dream passes.
5. **Explicit user requests to remember/forget.** If the user explicitly asks to remember or forget a project fact right now, you may directly edit/create the relevant `.md` file inside `<memoryDir>` (using frontmatter `name`, `description`, `type`) and keep `MEMORY.md` concise (< 200 lines).
