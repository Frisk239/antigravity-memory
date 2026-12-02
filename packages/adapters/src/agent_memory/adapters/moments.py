"""Three universal moments and their host event dialects."""

from __future__ import annotations

MOMENT_INJECT = "inject"
MOMENT_PAUSE = "pause"
MOMENT_EVICT = "evict"
MOMENT_COMPACT_CHECK = "compact_check"

HOST_CLAUDE_CODE = "claude-code"
HOST_CODEX = "codex"
HOST_MUSE_CODE = "muse-code"
HOST_ANTIGRAVITY = "antigravity"
HOST_GENERIC = "generic"

DIALECTS: dict[str, dict[str, str]] = {
    HOST_CLAUDE_CODE: {
        "SessionStart": MOMENT_INJECT,
        "Stop": MOMENT_PAUSE,
        "SessionEnd": MOMENT_PAUSE,
        "PreCompact": MOMENT_EVICT,
    },
    HOST_CODEX: {
        "SessionStart": MOMENT_INJECT,
        "Stop": MOMENT_PAUSE,
        "PreCompact": MOMENT_EVICT,
    },
    HOST_MUSE_CODE: {
        "SessionStart": MOMENT_INJECT,
        "Stop": MOMENT_PAUSE,
        "SessionEnd": MOMENT_PAUSE,
        "PreCompact": MOMENT_EVICT,
    },
    HOST_ANTIGRAVITY: {
        "SessionStart": MOMENT_INJECT,
        "PreInvocation": MOMENT_COMPACT_CHECK,
        "Stop": MOMENT_PAUSE,
    },
    HOST_GENERIC: {
        MOMENT_INJECT: MOMENT_INJECT,
        MOMENT_PAUSE: MOMENT_PAUSE,
        MOMENT_EVICT: MOMENT_EVICT,
    },
}


def moment_for(host: str, event: str) -> str | None:
    return DIALECTS.get(host, {}).get(event)


def hosts() -> tuple[str, ...]:
    return tuple(DIALECTS)
