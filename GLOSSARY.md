# Antigravity Memory

Pure Node.js, per-project Markdown long-term memory and Auto-Dream plugin for Google Antigravity.

## Language

**Project**:
An isolated memory boundary identified by the normalized root path of an Antigravity workspace, aligned up to its Git repository root when inside a Git repository.
_Avoid_: Repo, folder, global bucket, session group

**Unassigned Pool**:
A dedicated fallback Project (`_unassigned`) that holds conversations started without any workspace, kept strictly separate from every real Project.
_Avoid_: Global memory, default project, shared memory

**Project Memory Root**:
The flat directory on disk (`~/.antigravity-memory/projects/<slug>-<hash16>/memory/`) that owns one Project's `MEMORY.md` and topic Markdown files, plus sibling `.state/` and `.history/` folders.
_Avoid_: Global store, database, SQLite cache

**Memory Entry**:
A single Markdown file (`<slug>.md`) inside a Project Memory Root with YAML frontmatter (`name`, `description`, `type`, `originSessionId`) where `type` is one of `user`, `feedback`, `project`, or `reference`.
_Avoid_: Chunk, embedding, vector record

**Memory Index**:
The bounded `MEMORY.md` file (capped at 200 lines and 25 KB) inside a Project Memory Root listing one-line pointers (`- [Title](file.md) — hook`) to active Memory Entries; the sole static memory payload injected into a session.
_Avoid_: Summary dump, full memory

**Compaction Checkpoint**:
The `SYSTEM` `CHECKPOINT` entry Antigravity writes to `transcript.jsonl` when a conversation compacts, triggering a one-time Memory Index re-injection and boundary Extraction.
_Avoid_: Summary turn, reset event

**Extraction**:
The asynchronous background pass triggered after a `Stop` or Compaction Checkpoint that inspects only new conversation turns plus the existing Memory Entry manifest and writes or updates durable Memory Entries.
_Avoid_: Auto-save, logging, indexing

**Dream Pass**:
The 4-phase consolidation cycle (Orient → Gather → Consolidate → Prune & Index) that merges duplicates, converts relative dates to absolute, removes contradictions, reconciles against `AGENTS.md`, and snapshots prior state to `.history/` before modifying files.
_Avoid_: Garbage collection, reindexing

**Memory Sidecar**:
The plugin-managed local Node.js process (`sidecars/memory_ui/sidecar.json`) serving loopback-only (`127.0.0.1`) APIs and mounting the ZCode-style Memory management page into Antigravity's Settings modal over local CDP.
_Avoid_: Daemon hack, ASAR patch, external server
