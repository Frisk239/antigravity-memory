from __future__ import annotations

import json
import pathlib

from agent_memory.adapters import antigravity_session, doctor, hook_entry, moments, setup
from agent_memory.core.store import Store
from agent_memory.executor.hosts import (
    HOST_ANTIGRAVITY,
    AntigravityDialect,
    HostSpec,
)


def test_antigravity_transcript_extracts_clean_user_and_assistant(tmp_path: pathlib.Path) -> None:
    log = tmp_path / "transcript.jsonl"
    rows = [
        {
            "step_index": 0,
            "source": "USER_EXPLICIT",
            "type": "USER_INPUT",
            "content": (
                "<USER_REQUEST>\nAlways use pnpm in this repo.\n</USER_REQUEST>\n"
                "<ADDITIONAL_METADATA>\n"
                "The current local time is: 2026-11-30.\n"
                "</ADDITIONAL_METADATA>"
            ),
        },
        {
            "step_index": 1,
            "source": "MODEL",
            "type": "PLANNER_RESPONSE",
            "thinking": "internal thought",
            "tool_calls": [{"name": "read_file"}],
        },
        {
            "step_index": 2,
            "source": "MODEL",
            "type": "GENERIC",
            "content": "noisy tool output that should be ignored",
        },
        {
            "step_index": 3,
            "source": "MODEL",
            "type": "PLANNER_RESPONSE",
            "content": "Got it, I will use pnpm for all package operations.",
        },
    ]
    log.write_text("\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8")

    extracted = antigravity_session.items(log)
    assert extracted == [
        "user: Always use pnpm in this repo.",
        "assistant: Got it, I will use pnpm for all package operations.",
    ]


def test_antigravity_hook_inject_and_stop(tmp_path: pathlib.Path) -> None:
    store = Store(tmp_path / "store")
    store.init()
    (store.root / "MEMORY.md").write_text("# Memory\n- Use pnpm\n", encoding="utf-8")

    start_event = hook_entry.normalize_event(
        {
            "hookEventName": "SessionStart",
            "conversationId": "conv-123",
            "transcriptPath": str(tmp_path / "transcript.jsonl"),
        },
        moments.HOST_ANTIGRAVITY,
    )
    launched_dreams: list[str] = []
    response = hook_entry.handle(
        store,
        start_event,
        dream_launch=lambda _s, h: launched_dreams.append(h),
    )
    assert "injectSteps" in response
    steps = response["injectSteps"]
    assert isinstance(steps, list) and len(steps) == 1
    assert "Use pnpm" in steps[0]["systemMessage"]["systemMessage"]
    assert launched_dreams == [moments.HOST_ANTIGRAVITY]

    log = tmp_path / "transcript.jsonl"
    log.write_text(
        json.dumps(
            {
                "step_index": 0,
                "source": "USER_EXPLICIT",
                "type": "USER_INPUT",
                "content": "<USER_REQUEST>\nRemember to run pytest.\n</USER_REQUEST>",
            }
        )
        + "\n",
        encoding="utf-8",
    )
    stop_event = hook_entry.normalize_event(
        {
            "hookEventName": "Stop",
            "conversationId": "conv-123",
            "transcriptPath": str(log),
        },
        moments.HOST_ANTIGRAVITY,
    )
    launched_distills: list[tuple[str, str]] = []
    stop_resp = hook_entry.handle(
        store,
        stop_event,
        launch=lambda _s, sid, h: launched_distills.append((sid, h)) or True,
        dream_launch=lambda _s, _h: None,
    )
    assert stop_resp["moment"] == moments.MOMENT_PAUSE
    assert stop_resp["session"] == "conv-123"
    assert launched_distills == [("conv-123", moments.HOST_ANTIGRAVITY)]


def test_antigravity_setup_and_doctor(tmp_path: pathlib.Path) -> None:
    store = Store(tmp_path / "store")
    store.init()
    hooks_path = tmp_path / "plugin" / "hooks.json"

    installed = setup.install(
        moments.HOST_ANTIGRAVITY,
        settings_path=hooks_path,
        store_root=store.root,
        mcp=True,
    )
    assert installed == hooks_path
    assert (hooks_path.parent / "plugin.json").is_file()
    assert (hooks_path.parent / "skills" / "agent-memory" / "SKILL.md").is_file()
    assert (hooks_path.parent / "mcp_config.json").is_file()

    hooks_json = json.loads(hooks_path.read_text(encoding="utf-8"))
    assert "agent-memory" in hooks_json
    assert len(hooks_json["agent-memory"]["SessionStart"]) == 1
    assert len(hooks_json["agent-memory"]["PreInvocation"]) == 1
    assert len(hooks_json["agent-memory"]["Stop"]) == 1

    checks = doctor._hook_checks(hooks_json, moments.HOST_ANTIGRAVITY, store.root, hooks_path)
    assert len(checks) == 1
    assert checks[0].ok, checks[0].detail


def test_antigravity_preinvocation_reinjects_only_after_compact(tmp_path: pathlib.Path) -> None:
    store = Store(tmp_path / "store")
    store.init()
    (store.root / "MEMORY.md").write_text("# Memory\n- Use pnpm\n", encoding="utf-8")
    log = tmp_path / "transcript.jsonl"
    log.write_text(
        json.dumps(
            {
                "step_index": 0,
                "source": "USER_EXPLICIT",
                "type": "USER_INPUT",
                "content": "<USER_REQUEST>\nHello\n</USER_REQUEST>",
            }
        )
        + "\n",
        encoding="utf-8",
    )

    pre_event = hook_entry.normalize_event(
        {
            "hookEventName": "PreInvocation",
            "conversationId": "conv-compact",
            "transcriptPath": str(log),
        },
        moments.HOST_ANTIGRAVITY,
    )
    launched: list[tuple[str, str]] = []

    # Before any CHECKPOINT: no injection, zero cache impact
    assert hook_entry.handle(store, pre_event, launch=lambda _s, sid, h: True) == {}

    # After compaction CHECKPOINT at step 50: re-injects once and launches distill
    with log.open("a", encoding="utf-8") as fh:
        fh.write(
            json.dumps(
                {
                    "step_index": 50,
                    "source": "SYSTEM",
                    "type": "CHECKPOINT",
                    "content": "# Resuming from a compaction\n",
                }
            )
            + "\n"
        )
    resp = hook_entry.handle(
        store,
        pre_event,
        launch=lambda _s, sid, h: launched.append((sid, h)) or True,
        dream_launch=lambda _s, _h: None,
    )
    assert "injectSteps" in resp
    assert "Use pnpm" in resp["injectSteps"][0]["systemMessage"]["systemMessage"]
    assert launched == [("conv-compact", moments.HOST_ANTIGRAVITY)]

    # Next turn without a new compaction: returns {} (no duplicate injection)
    assert hook_entry.handle(store, pre_event, launch=lambda _s, sid, h: True) == {}

    # Second compaction at step 120: re-injects again
    with log.open("a", encoding="utf-8") as fh:
        fh.write(
            json.dumps(
                {
                    "step_index": 120,
                    "source": "SYSTEM",
                    "type": "CHECKPOINT",
                    "content": "# Resuming from a compaction\n",
                }
            )
            + "\n"
        )
    resp2 = hook_entry.handle(
        store,
        pre_event,
        launch=lambda _s, sid, h: True,
        dream_launch=lambda _s, _h: None,
    )
    assert "injectSteps" in resp2


def test_antigravity_dialect_command_and_json_parsing(tmp_path: pathlib.Path) -> None:
    dialect = AntigravityDialect()
    spec = HostSpec(name=HOST_ANTIGRAVITY, binary="agy", model="gemini-4-neon-low")
    cmd = dialect.command(
        spec,
        tools_enabled=False,
        system_prompt="You are a distiller.",
        max_turns=1,
        store_root=None,
        answer_file=tmp_path / "answer.txt",
    )
    assert cmd[0] == "agy"
    assert "--input-format" in cmd and "stream-json" in cmd
    assert "--output-format" in cmd
    assert "--disable-slash-commands" in cmd
    assert dialect.disables_native_memory(" ".join(cmd))

    long_prompt = "x" * 40000
    inv_cmd, payload = dialect.invocation(cmd, long_prompt, "sys", tmp_path)
    assert inv_cmd == cmd
    parsed_in = json.loads(payload)
    assert parsed_in["event"] == "user"
    assert parsed_in["message"]["role"] == "user"
    assert long_prompt in parsed_in["message"]["content"]

    stream_raw = "\n".join(
        [
            json.dumps({"event": "init", "conversation_id": "abc"}),
            json.dumps(
                {
                    "event": "result",
                    "result": {
                        "conversation_id": "abc",
                        "status": "SUCCESS",
                        "response": "AGENT_MEMORY_READY\n",
                        "num_turns": 1,
                        "usage": {
                            "input_tokens": 100,
                            "cache_read_tokens": 50,
                            "output_tokens": 5,
                        },
                    },
                }
            ),
        ]
    )
    assert dialect.answer(stream_raw, tmp_path / "answer.txt") == "AGENT_MEMORY_READY"
    usage = dialect.usage(stream_raw)
    assert usage is not None
    assert usage.turns == 1
    assert usage.input_tokens == 100
    assert usage.cached_input_tokens == 50
    assert usage.output_tokens == 5
