from __future__ import annotations

from datetime import UTC, datetime, timedelta
import json
from types import SimpleNamespace

import pytest
from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage, SystemMessage

from agent.privacy.disclosure import (
    DestinationPolicy,
    DisclosureBlocked,
    DisclosureBroker,
    DisclosureGrant,
    DisclosureGrantStore,
    DisclosureModelAdapter,
    DisclosurePolicy,
    ProtectionMode,
)


def _broker(
    tmp_path,
    *,
    mode: ProtectionMode = ProtectionMode.protect_for_me,
    grant_store: DisclosureGrantStore | None = None,
) -> DisclosureBroker:
    return DisclosureBroker(
        policy=DisclosurePolicy(
            mode=mode,
            receipt_path=tmp_path / "privacy-receipts.jsonl",
            destinations={
                "openrouter": DestinationPolicy(
                    name="openrouter",
                    endpoint="https://openrouter.ai/api/v1",
                    approved_models=frozenset({"google/test"}),
                    data_collection="deny",
                    zdr=True,
                    prompt_logging=False,
                    response_caching=False,
                )
            },
        ),
        alias_key=b"test-alias-key",
        grant_store=grant_store,
    )


def test_messages_go_out_as_written_with_no_aliases_or_tags(tmp_path) -> None:
    broker = _broker(tmp_path)
    original = "Ask Jane Doe to email jane@example.com about the launch."

    prepared = broker.prepare_messages(
        [HumanMessage(content=original)],
        destination="openrouter",
        model="google/test",
        purpose="chat",
        thread_id="thread-1",
    )

    assert prepared.messages[0].content == original
    assert prepared.transformations == ()
    restored = prepared.restore_message(AIMessage(content="Jane Doe said yes."))
    assert restored.content == "Jane Doe said yes."

    broker.complete(prepared, outcome="success")
    receipt_text = (tmp_path / "privacy-receipts.jsonl").read_text(encoding="utf-8")
    receipts = [json.loads(line) for line in receipt_text.splitlines()]
    assert [item["outcome"] for item in receipts] == ["authorized", "success"]
    # Receipts keep metadata only, never the prompt itself.
    assert original not in receipt_text


def test_system_and_user_messages_are_unchanged(tmp_path) -> None:
    prepared = _broker(tmp_path).prepare_messages(
        [
            SystemMessage(content="Answer briefly."),
            HumanMessage(content="Who won, Detroit Pistons or Memphis Grizzlies?"),
        ],
        destination="openrouter",
        model="google/test",
        purpose="chat",
        thread_id="thread-1",
    )

    assert prepared.messages[0].content == "Answer briefly."
    assert prepared.messages[1].content == "Who won, Detroit Pistons or Memphis Grizzlies?"


def test_attachment_text_is_converted_at_disclosure_seam_without_aliasing(tmp_path) -> None:
    prepared = _broker(tmp_path).prepare_messages(
        [HumanMessage(content=[
            {"type": "text", "text": "Summarize this"},
            {
                "type": "vellum_attachment_text",
                "name": "private note.txt",
                "text": "Jane Doe can be reached at jane@example.com.",
                "egress_scope": "current_turn",
                "metadata_stripped": True,
            },
        ])],
        destination="openrouter",
        model="google/test",
        purpose="chat",
        thread_id="thread-1",
    )

    parts = prepared.messages[0].content
    assert [part["type"] for part in parts] == ["text", "text"]
    assert "vellum_attachment" not in str(parts)
    assert "<ATTACHED_DOCUMENT" in parts[1]["text"]
    assert "Jane Doe can be reached at jane@example.com." in parts[1]["text"]


def test_attachment_binary_requires_current_intent_and_stripped_metadata(tmp_path) -> None:
    broker = _broker(tmp_path)
    unsafe = HumanMessage(content=[{
        "type": "vellum_attachment_image",
        "name": "photo.png",
        "mime_type": "image/png",
        "data_url": "data:image/png;base64,ZmFrZQ==",
        "egress_scope": "",
        "metadata_stripped": False,
    }])

    with pytest.raises(DisclosureBlocked, match="attachment disclosure"):
        broker.prepare_messages(
            [unsafe], destination="openrouter", model="google/test", purpose="chat", thread_id="thread-1"
        )

    safe = unsafe.model_copy(update={"content": [{
        **unsafe.content[0], "egress_scope": "current_turn", "metadata_stripped": True,
    }]})
    prepared = broker.prepare_messages(
        [safe], destination="openrouter", model="google/test", purpose="chat", thread_id="thread-1"
    )
    assert prepared.messages[0].content == [{
        "type": "image_url", "image_url": {"url": "data:image/png;base64,ZmFrZQ=="}
    }]


def test_broker_uses_locally_issued_scoped_grant(tmp_path) -> None:
    store = DisclosureGrantStore(tmp_path / "grants.db")
    broker = _broker(tmp_path, mode=ProtectionMode.ask_before_sharing, grant_store=store)
    grant = store.issue(
        mode=ProtectionMode.ask_before_sharing,
        destinations={"openrouter"},
        purposes={"chat"},
        thread_id="thread-1",
        categories={"PERSON"},
        expires_at=datetime.now(UTC) + timedelta(minutes=5),
    )

    prepared = broker.prepare_messages(
        [HumanMessage(content="Ask Jane Doe")],
        destination="openrouter",
        model="google/test",
        purpose="chat",
        thread_id="thread-1",
    )

    assert prepared.decision_source == f"grant:{grant.id}"
    assert prepared.messages[0].content == "Ask Jane Doe"


@pytest.mark.parametrize(
    "mode",
    [
        ProtectionMode.ask_before_sharing,
        ProtectionMode.protect_for_me,
        ProtectionMode.full_context,
    ],
)
def test_hard_secrets_are_blocked_in_every_cloud_mode(tmp_path, mode: ProtectionMode) -> None:
    broker = _broker(tmp_path, mode=mode)

    with pytest.raises(DisclosureBlocked, match="sensitive content"):
        broker.prepare_messages(
            [HumanMessage(content="Use api_key=super-secret-value")],
            destination="openrouter",
            model="google/test",
            purpose="chat",
            thread_id="thread-1",
        )

    receipt_text = (tmp_path / "privacy-receipts.jsonl").read_text(encoding="utf-8")
    assert "super-secret-value" not in receipt_text
    assert json.loads(receipt_text)["outcome"] == "blocked"


def test_full_context_requires_a_scoped_unexpired_grant(tmp_path) -> None:
    broker = _broker(tmp_path, mode=ProtectionMode.full_context)
    messages = [HumanMessage(content="Email Jane Doe at jane@example.com")]

    with pytest.raises(DisclosureBlocked, match="approval"):
        broker.prepare_messages(
            messages,
            destination="openrouter",
            model="google/test",
            purpose="chat",
            thread_id="thread-1",
        )

    grant = DisclosureGrant(
        mode=ProtectionMode.full_context,
        destinations=frozenset({"openrouter"}),
        purposes=frozenset({"chat"}),
        thread_id="thread-1",
        categories=frozenset({"PERSON", "EMAIL"}),
        expires_at=datetime.now(UTC) + timedelta(minutes=5),
    )
    prepared = broker.prepare_messages(
        messages,
        destination="openrouter",
        model="google/test",
        purpose="chat",
        thread_id="thread-1",
        grant=grant,
    )

    assert prepared.messages[0].content == "Email Jane Doe at jane@example.com"
    assert prepared.decision_source == f"grant:{grant.id}"


def test_expired_grant_cannot_expand_the_scope(tmp_path) -> None:
    broker = _broker(tmp_path, mode=ProtectionMode.full_context)
    grant = DisclosureGrant(
        mode=ProtectionMode.full_context,
        destinations=frozenset({"openrouter"}),
        purposes=frozenset({"chat"}),
        thread_id="thread-1",
        categories=frozenset({"PERSON"}),
        expires_at=datetime.now(UTC) - timedelta(seconds=1),
    )

    with pytest.raises(DisclosureBlocked, match="approval"):
        broker.prepare_messages(
            [HumanMessage(content="Ask Jane Doe")],
            destination="openrouter",
            model="google/test",
            purpose="chat",
            thread_id="thread-1",
            grant=grant,
        )


def test_destination_and_model_allowlists_fail_closed(tmp_path) -> None:
    broker = _broker(tmp_path)

    with pytest.raises(DisclosureBlocked, match="destination"):
        broker.prepare_messages(
            [HumanMessage(content="hello")],
            destination="openai",
            model="openai/gpt-test",
            purpose="chat",
            thread_id="thread-1",
        )

    with pytest.raises(DisclosureBlocked, match="model"):
        broker.prepare_messages(
            [HumanMessage(content="hello")],
            destination="openrouter",
            model="unreviewed/model",
            purpose="chat",
            thread_id="thread-1",
        )


def test_ask_before_sharing_requires_approval_even_for_green_content(tmp_path) -> None:
    broker = _broker(tmp_path, mode=ProtectionMode.ask_before_sharing)

    with pytest.raises(DisclosureBlocked, match="approval"):
        broker.prepare_messages([HumanMessage(content="Explain photosynthesis")],
                                destination="openrouter", model="google/test", purpose="chat", thread_id="thread-1")

    grant = DisclosureGrant(
        mode=ProtectionMode.ask_before_sharing,
        destinations=frozenset({"openrouter"}),
        purposes=frozenset({"chat"}),
        thread_id="thread-1",
        categories=frozenset(),
        expires_at=datetime.now(UTC) + timedelta(minutes=5),
    )
    prepared = broker.prepare_messages(
        [HumanMessage(content="Explain photosynthesis")],
        destination="openrouter",
        model="google/test",
        purpose="chat",
        thread_id="thread-1",
        grant=grant,
    )

    assert prepared.messages[0].content == "Explain photosynthesis"


class FakeExternalModel:
    def __init__(self) -> None:
        self.calls = 0
        self.seen_messages = []

    async def ainvoke(self, messages, **kwargs):
        self.calls += 1
        self.seen_messages = messages
        return AIMessage(content=f"Cloud saw: {messages[0].content}")

    async def astream(self, messages, **kwargs):
        self.calls += 1
        self.seen_messages = messages
        alias = messages[0].content
        split_at = len(alias) // 2
        yield AIMessageChunk(content=f"Answer about {alias[:split_at]}")
        yield AIMessageChunk(content=alias[split_at:])

    def bind_tools(self, tools):
        return self


class FakeExternalAdapter:
    provider = "openrouter"

    def __init__(self, model: FakeExternalModel) -> None:
        self.model = model

    def build_model(self, **kwargs):
        return self.model


def _protected_model(tmp_path):
    external = FakeExternalModel()
    adapter = DisclosureModelAdapter(
        adapter=FakeExternalAdapter(external),
        broker=_broker(tmp_path),
    )
    model = adapter.build_model(
        target=SimpleNamespace(model="google/test"),
        thread_id="thread-1",
    )
    return model, external


@pytest.mark.asyncio
async def test_model_adapter_sends_and_returns_text_unchanged(tmp_path) -> None:
    model, external = _protected_model(tmp_path)

    result = await model.ainvoke([HumanMessage(content="Ask Jane Doe to email jane@example.com")])

    assert external.calls == 1
    assert external.seen_messages[0].content == "Ask Jane Doe to email jane@example.com"
    assert result.content == "Cloud saw: Ask Jane Doe to email jane@example.com"


@pytest.mark.asyncio
async def test_model_adapter_blocks_secrets_before_external_model_call(tmp_path) -> None:
    model, external = _protected_model(tmp_path)

    with pytest.raises(DisclosureBlocked, match="sensitive content"):
        await model.ainvoke(
            [HumanMessage(content="Use api_key=super-secret-value")]
        )

    assert external.calls == 0


@pytest.mark.asyncio
async def test_model_adapter_streams_text_unchanged(tmp_path) -> None:
    model, external = _protected_model(tmp_path)

    chunks = [chunk async for chunk in model.astream([HumanMessage(content="Jane Doe")])]

    assert external.seen_messages[0].content == "Jane Doe"
    assert "".join(chunk.content for chunk in chunks) == "Answer about Jane Doe"


@pytest.mark.asyncio
async def test_model_failure_records_metadata_without_prompt_content(tmp_path) -> None:
    class FailingExternalModel(FakeExternalModel):
        async def ainvoke(self, messages, **kwargs):
            self.calls += 1
            self.seen_messages = messages
            raise RuntimeError("provider failed")

    external = FailingExternalModel()
    adapter = DisclosureModelAdapter(adapter=FakeExternalAdapter(external), broker=_broker(tmp_path))
    model = adapter.build_model(target=SimpleNamespace(model="google/test"), thread_id="thread-1")

    with pytest.raises(RuntimeError, match="provider failed"):
        await model.ainvoke([HumanMessage(content="Ask Jane Doe")])

    receipt_text = (tmp_path / "privacy-receipts.jsonl").read_text(encoding="utf-8")
    receipts = [json.loads(line) for line in receipt_text.splitlines()]
    assert [item["outcome"] for item in receipts] == ["authorized", "failed"]
    assert external.calls == 1
    assert "Jane Doe" not in receipt_text


class FakeToolCallingModel(FakeExternalModel):
    """Streams a tool call whose arguments are split across chunks."""

    async def astream(self, messages, **kwargs):
        self.calls += 1
        self.seen_messages = messages
        text = messages[0].content
        args = json.dumps({"description": f"Move {text} to the sidebar"})
        middle = args.index(text) + len(text) // 2
        yield AIMessageChunk(content="", tool_call_chunks=[
            {"name": "workspace_files", "args": args[:middle], "id": "call-1", "index": 0, "type": "tool_call_chunk"}])
        yield AIMessageChunk(content="", tool_call_chunks=[
            {"name": None, "args": args[middle:], "id": None, "index": 0, "type": "tool_call_chunk"}])


@pytest.mark.asyncio
async def test_model_adapter_keeps_tool_call_arguments_intact(tmp_path) -> None:
    external = FakeToolCallingModel()
    adapter = DisclosureModelAdapter(adapter=FakeExternalAdapter(external), broker=_broker(tmp_path))
    model = adapter.build_model(target=SimpleNamespace(model="google/test"), thread_id="thread-1")

    combined = None
    async for chunk in model.astream([HumanMessage(content="Jane Doe")]):
        combined = chunk if combined is None else combined + chunk

    call = combined.tool_calls[0]
    assert call["name"] == "workspace_files"
    assert call["args"] == {"description": "Move Jane Doe to the sidebar"}
