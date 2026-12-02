"""Parse Antigravity transcript.jsonl into plain user/assistant conversation turns."""

from __future__ import annotations

import json
import pathlib
import re

USER_REQUEST_RE = re.compile(r"<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>", re.DOTALL)
METADATA_BLOCK_RE = re.compile(
    r"<(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE)>.*?"
    r"</(?:ADDITIONAL_METADATA|USER_SETTINGS_CHANGE|SYSTEM_MESSAGE)>",
    re.DOTALL,
)


def items(path: pathlib.Path) -> list[str]:
    """Extract only explicit user turns and final assistant responses from Antigravity logs."""
    if not path.exists():
        return []
    found: list[str] = []
    for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        try:
            entry = json.loads(stripped)
        except json.JSONDecodeError:
            continue
        if not isinstance(entry, dict):
            continue
        rendered = _render_entry(entry)
        if rendered:
            found.append(rendered)
    return found


def latest_checkpoint_step(path: pathlib.Path) -> int | None:
    """Return the highest step_index of a SYSTEM CHECKPOINT (compaction) in transcript.jsonl."""
    if not path.exists():
        return None
    latest: int | None = None
    for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        if '"CHECKPOINT"' not in line:
            continue
        try:
            entry = json.loads(line)
        except json.JSONDecodeError:
            continue
        if (
            isinstance(entry, dict)
            and entry.get("type") == "CHECKPOINT"
            and entry.get("source") == "SYSTEM"
        ):
            step = entry.get("step_index")
            if (
                isinstance(step, int)
                and not isinstance(step, bool)
                and (latest is None or step > latest)
            ):
                latest = step
    return latest


def _render_entry(entry: dict[str, object]) -> str:
    step_type = entry.get("type")
    source = entry.get("source")
    raw_content = entry.get("content")
    if not isinstance(raw_content, str):
        return ""
    if step_type == "USER_INPUT" and source == "USER_EXPLICIT":
        cleaned = _clean_user_text(raw_content)
        return f"user: {cleaned}" if cleaned else ""
    if step_type == "PLANNER_RESPONSE" and source == "MODEL":
        cleaned = raw_content.strip()
        return f"assistant: {cleaned}" if cleaned else ""
    return ""


def _clean_user_text(text: str) -> str:
    match = USER_REQUEST_RE.search(text)
    if match:
        return match.group(1).strip()
    cleaned = METADATA_BLOCK_RE.sub("", text).strip()
    return cleaned
