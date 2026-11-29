from __future__ import annotations

import asyncio
import pytest

from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage

from agent.llm.routing.models import FallbackTarget
from agent.llm.routing.engine import RoutingEngine
from agent.privacy.disclosure import DisclosureBlocked
from agent.llm.routing.models import (
    CredentialRecord,
    FallbackTarget,
    RoutingStreamInterrupted,
    RoutingTerminalError,
)
from agent.llm.routing.pool import CredentialPool
from agent.llm.routing.store import RoutingStore


class FakeStatusError(RuntimeError):
    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.response = type("Response", (), {"status_code": status_code, "headers": {}})()


class StaticResolver:
    def resolve(self, credential: CredentialRecord) -> str:
        return credential.label


class FakeModel:
    def __init__(self, adapter: "FakeAdapter", outcome) -> None:
        self.adapter = adapter
        self.outcome = outcome

    def bind_tools(self, tools):
        self.adapter.bound_tools = list(tools)
        self.adapter.bound_tools_history.append(list(tools))
        return self

    async def ainvoke(self, messages, **kwargs):
        if isinstance(self.outcome, BaseException):
            raise self.outcome
        return self.outcome

    async def astream(self, messages, **kwargs):
        for item in self.outcome:
            if isinstance(item, BaseException):
                raise item
            yield item


class FakeAdapter:
    def __init__(self, outcomes: list[object]) -> None:
        self.outcomes = list(outcomes)
        self.calls: list[tuple[str, str]] = []
        self.bound_tools: list[object] = []
        self.bound_tools_history: list[list[object]] = []
        self.kwargs_history: list[dict] = []

    def build_model(self, *, target, secret, **kwargs):
        self.calls.append((target.model, secret))
        self.kwargs_history.append(dict(kwargs))
        return FakeModel(self, self.outcomes.pop(0))


def add_credential(store: RoutingStore, provider: str, label: str) -> None:
    store.upsert_credential(
        CredentialRecord(
            provider=provider,
            label=label,
            source=f"keyring:{label}",
            fingerprint=f"fp:{label}",
        )
    )


def build_engine(tmp_path, *, openrouter_outcomes, openai_outcomes=()):
    store = RoutingStore(tmp_path / "routing.db")
    pool = CredentialPool(store)
    openrouter = FakeAdapter(list(openrouter_outcomes))
    openai = FakeAdapter(list(openai_outcomes))
    engine = RoutingEngine(
        store=store,
        pool=pool,
        secret_resolver=StaticResolver(),
        adapters={"openrouter": openrouter, "openai": openai},
        async_sleep=lambda _seconds: asyncio.sleep(0),
        jitter=lambda: 0.0,
    )
    return store, engine, openrouter, openai


def test_invocation_deadline_cancels_provider_and_releases_credential(tmp_path):
    async def scenario():
        store, engine, adapter, _ = build_engine(tmp_path, openrouter_outcomes=[])
        add_credential(store, "openrouter", "deadline-key")
        cancelled = []
        class SlowModel:
            async def ainvoke(self, messages, **kwargs):
                try:
                    await asyncio.sleep(10)
                finally:
                    cancelled.append(True)
        adapter.build_model = lambda **kwargs:SlowModel()
        releases = []
        release = engine.pool.release
        async def record_release(lease):
            releases.append(lease.id)
            await release(lease)
        engine.pool.release = record_release
        with pytest.raises(TimeoutError):
            await engine.ainvoke(messages=[HumanMessage(content="test")], primary_model="google/primary", request_timeout=.02)
        assert cancelled == [True]
        assert len(releases) == 1
        # A subsequent request can use the same credential.
        adapter.build_model = lambda **kwargs:FakeModel(adapter, AIMessage(content="ready"))
        assert (await engine.ainvoke(messages=[], primary_model="google/primary", request_timeout=1)).content == "ready"
    asyncio.run(scenario())


def test_pool_rotation_precedes_model_fallback(tmp_path) -> None:
    async def scenario() -> None:
        store, engine, adapter, _ = build_engine(
            tmp_path,
            openrouter_outcomes=[
                FakeStatusError(401, "expired"),
                AIMessage(content="primary on second key"),
            ],
        )
        add_credential(store, "openrouter", "key-1")
        add_credential(store, "openrouter", "key-2")
        store.replace_fallbacks(
            [FallbackTarget(provider="openai", model="openai/fallback")]
        )

        result = await engine.ainvoke(
            messages=[HumanMessage(content="hello")],
            primary_model="google/primary",
        )

        assert result.content == "primary on second key"
        assert adapter.calls == [
            ("google/primary", "key-1"),
            ("google/primary", "key-2"),
        ]
        attempts = store.list_attempts(limit=10, offset=0)
        assert [attempt.outcome for attempt in attempts] == ["failure", "success"]
        assert [attempt.fallback_index for attempt in attempts] == [0, 0]
        assert attempts[0].failure_kind == "auth"

    asyncio.run(scenario())


def test_catalog_openai_model_uses_openrouter_when_no_native_route_is_configured(tmp_path) -> None:
    store, engine, _, _ = build_engine(
        tmp_path,
        openrouter_outcomes=[AIMessage(content="ok")],
        openai_outcomes=[AIMessage(content="native")],
    )
    add_credential(store, "openrouter", "or-key")
    add_credential(store, "openai", "oa-key")

    plan = engine.build_plan("openai/gpt-5.6-sol")

    assert plan.targets[0].provider == "openrouter"


def test_local_primary_does_not_silently_fallback_to_cloud(tmp_path) -> None:
    store, engine, _, _ = build_engine(tmp_path, openrouter_outcomes=[])
    store.replace_fallbacks(
        [FallbackTarget(provider="openai", model="openai/fallback")]
    )

    plan = engine.build_plan("ollama/qwen3.5:9b")

    assert [(target.provider, target.model) for target in plan.targets] == [
        ("ollama", "ollama/qwen3.5:9b")
    ]


def test_model_unavailable_uses_fallback_and_next_call_restores_primary(tmp_path) -> None:
    async def scenario() -> None:
        store, engine, openrouter, openai = build_engine(
            tmp_path,
            openrouter_outcomes=[
                FakeStatusError(404, "missing"),
                AIMessage(content="primary restored"),
            ],
            openai_outcomes=[AIMessage(content="fallback")],
        )
        add_credential(store, "openrouter", "or-key")
        add_credential(store, "openai", "oa-key")
        store.replace_fallbacks(
            [FallbackTarget(provider="openai", model="openai/fallback")]
        )

        first = await engine.ainvoke(
            messages=[HumanMessage(content="one")],
            primary_model="google/primary",
        )
        second = await engine.ainvoke(
            messages=[HumanMessage(content="two")],
            primary_model="google/primary",
        )

        assert first.content == "fallback"
        assert second.content == "primary restored"
        assert openrouter.calls == [
            ("google/primary", "or-key"),
            ("google/primary", "or-key"),
        ]
        assert openai.calls == [("openai/fallback", "oa-key")]

    asyncio.run(scenario())


def test_generic_429_retries_same_key_once(tmp_path) -> None:
    async def scenario() -> None:
        store, engine, adapter, _ = build_engine(
            tmp_path,
            openrouter_outcomes=[
                FakeStatusError(429, "transient"),
                AIMessage(content="recovered"),
            ],
        )
        add_credential(store, "openrouter", "same-key")

        result = await engine.ainvoke(
            messages=[HumanMessage(content="hello")],
            primary_model="google/primary",
        )

        assert result.content == "recovered"
        assert adapter.calls == [
            ("google/primary", "same-key"),
            ("google/primary", "same-key"),
        ]

    asyncio.run(scenario())


def test_disclosure_block_fails_without_retry_or_fallback(tmp_path) -> None:
    async def scenario() -> None:
        store, engine, _, openai = build_engine(
            tmp_path,
            openrouter_outcomes=[DisclosureBlocked("model is not approved")],
            openai_outcomes=[AIMessage(content="must not run")],
        )
        add_credential(store, "openrouter", "or-key")
        add_credential(store, "openai", "oa-key")
        store.replace_fallbacks(
            [FallbackTarget(provider="openai", model="openai/fallback")]
        )

        async def unexpected_sleep(_seconds: float) -> None:
            raise AssertionError("locally blocked requests must not enter retry backoff")

        engine.async_sleep = unexpected_sleep
        try:
            await engine.ainvoke(
                messages=[HumanMessage(content="hello")],
                primary_model="openai/gpt-5.6-sol",
            )
        except RoutingTerminalError as exc:
            assert exc.failures[0].kind == "invalid_request"
        else:
            raise AssertionError("disclosure blocks must fail immediately")
        assert openai.calls == []

    asyncio.run(scenario())


def test_invalid_request_does_not_fallback_or_leak_raw_error(tmp_path) -> None:
    async def scenario() -> None:
        store, engine, _, openai = build_engine(
            tmp_path,
            openrouter_outcomes=[FakeStatusError(400, "Bearer sk-secret invalid parameter")],
            openai_outcomes=[AIMessage(content="must not run")],
        )
        add_credential(store, "openrouter", "or-key")
        add_credential(store, "openai", "oa-key")
        store.replace_fallbacks(
            [FallbackTarget(provider="openai", model="openai/fallback")]
        )

        try:
            await engine.ainvoke(
                messages=[HumanMessage(content="hello")],
                primary_model="google/primary",
            )
        except RoutingTerminalError as exc:
            assert "sk-secret" not in str(exc)
            assert exc.failures[0].summary == "The model provider refused this request. Try again, or pick another model"
        else:
            raise AssertionError("invalid requests must fail without fallback")
        assert openai.calls == []

    asyncio.run(scenario())


def test_tools_are_bound_on_the_selected_attempt(tmp_path) -> None:
    async def scenario() -> None:
        store, engine, adapter, _ = build_engine(
            tmp_path,
            openrouter_outcomes=[AIMessage(content="", tool_calls=[{"name": "lookup", "args": {}, "id": "1"}])],
        )
        add_credential(store, "openrouter", "or-key")
        tools = [{"type": "function", "function": {"name": "lookup", "parameters": {"type": "object"}}}]

        result = await engine.ainvoke(
            messages=[HumanMessage(content="lookup")],
            primary_model="google/primary",
            tools=tools,
        )

        assert result.tool_calls[0]["name"] == "lookup"
        assert adapter.bound_tools == tools

    asyncio.run(scenario())


def test_route_unavailable_with_tools_keeps_tools_on_relaxed_route(tmp_path) -> None:
    async def scenario() -> None:
        store, engine, adapter, openai = build_engine(
            tmp_path,
            openrouter_outcomes=[
                FakeStatusError(404, "no endpoints found that can handle the requested parameters"),
                AIMessage(content="plain answer"),
            ],
            openai_outcomes=[AIMessage(content="fallback must not run")],
        )
        add_credential(store, "openrouter", "or-key")
        add_credential(store, "openai", "oa-key")
        store.replace_fallbacks(
            [FallbackTarget(provider="openai", model="openai/fallback")]
        )
        tools = [{"type": "function", "function": {"name": "lookup", "parameters": {"type": "object"}}}]

        result = await engine.ainvoke(
            messages=[HumanMessage(content="hello")],
            primary_model="google/primary",
            tools=tools,
        )

        assert result.content == "plain answer"
        assert adapter.calls == [
            ("google/primary", "or-key"),
            ("google/primary", "or-key"),
        ]
        # The wider route is tried with the tools still bound; dropping them
        # left the model unable to act (it then said its tools were missing).
        assert adapter.bound_tools_history == [tools, tools]
        assert adapter.kwargs_history[1]["policy"].require_parameters is False
        assert openai.calls == []
        attempts = store.list_attempts(limit=10, offset=0)
        assert [attempt.outcome for attempt in attempts] == ["failure", "success"]
        assert [attempt.fallback_index for attempt in attempts] == [0, 0]

    asyncio.run(scenario())


def test_model_unavailable_retries_same_model_with_relaxed_openrouter_policy(tmp_path) -> None:
    async def scenario() -> None:
        store, engine, adapter, openai = build_engine(
            tmp_path,
            openrouter_outcomes=[
                FakeStatusError(404, "no endpoints found that can handle the requested parameters"),
                AIMessage(content="relaxed answer"),
            ],
            openai_outcomes=[AIMessage(content="fallback must not run")],
        )
        add_credential(store, "openrouter", "or-key")
        add_credential(store, "openai", "oa-key")
        store.replace_fallbacks(
            [FallbackTarget(provider="openai", model="openai/fallback")]
        )

        result = await engine.ainvoke(
            messages=[HumanMessage(content="hello")],
            primary_model="google/primary",
        )

        assert result.content == "relaxed answer"
        assert adapter.calls == [
            ("google/primary", "or-key"),
            ("google/primary", "or-key"),
        ]
        first_policy = adapter.kwargs_history[0]["policy"]
        relaxed_policy = adapter.kwargs_history[1]["policy"]
        assert first_policy.require_parameters is True
        assert relaxed_policy.require_parameters is False
        assert relaxed_policy.order == ["Fireworks", "Together", "DeepInfra"]
        assert relaxed_policy.data_collection == "deny"
        assert relaxed_policy.zdr is True
        assert openai.calls == []

    asyncio.run(scenario())


def test_stream_falls_back_when_primary_fails_before_visible_chunk(tmp_path) -> None:
    async def scenario() -> None:
        store, engine, _, fallback = build_engine(
            tmp_path,
            openrouter_outcomes=[[FakeStatusError(404, "missing")]],
            openai_outcomes=[[AIMessageChunk(content="fallback")]],
        )
        add_credential(store, "openrouter", "or-key")
        add_credential(store, "openai", "oa-key")
        store.replace_fallbacks(
            [FallbackTarget(provider="openai", model="openai/fallback")]
        )

        chunks = [
            chunk
            async for chunk in engine.astream(
                messages=[HumanMessage(content="hello")],
                primary_model="google/primary",
            )
        ]

        assert "".join(str(chunk.content) for chunk in chunks) == "fallback"
        assert fallback.calls == [("openai/fallback", "oa-key")]
        attempts = store.list_attempts(limit=10, offset=0)
        assert [attempt.outcome for attempt in attempts] == ["failure", "success"]
        assert [attempt.fallback_index for attempt in attempts] == [0, 1]

    asyncio.run(scenario())


def test_stream_route_unavailable_with_tools_keeps_tools_on_relaxed_route(tmp_path) -> None:
    async def scenario() -> None:
        store, engine, adapter, fallback = build_engine(
            tmp_path,
            openrouter_outcomes=[
                [FakeStatusError(404, "no endpoints found that can handle the requested parameters")],
                [AIMessageChunk(content="plain stream")],
            ],
            openai_outcomes=[[AIMessageChunk(content="fallback must not run")]],
        )
        add_credential(store, "openrouter", "or-key")
        add_credential(store, "openai", "oa-key")
        store.replace_fallbacks(
            [FallbackTarget(provider="openai", model="openai/fallback")]
        )
        tools = [{"type": "function", "function": {"name": "lookup", "parameters": {"type": "object"}}}]

        chunks = [
            chunk
            async for chunk in engine.astream(
                messages=[HumanMessage(content="hello")],
                primary_model="google/primary",
                tools=tools,
            )
        ]

        assert "".join(str(chunk.content) for chunk in chunks) == "plain stream"
        assert adapter.calls == [
            ("google/primary", "or-key"),
            ("google/primary", "or-key"),
        ]
        assert adapter.bound_tools_history == [tools, tools]
        assert fallback.calls == []

    asyncio.run(scenario())


def test_stream_never_falls_back_after_visible_output(tmp_path) -> None:
    async def scenario() -> None:
        store, engine, _, fallback = build_engine(
            tmp_path,
            openrouter_outcomes=[[
                AIMessageChunk(content="partial"),
                FakeStatusError(503, "overloaded"),
            ]],
            openai_outcomes=[[AIMessageChunk(content="must not run")]],
        )
        add_credential(store, "openrouter", "or-key")
        add_credential(store, "openai", "oa-key")
        store.replace_fallbacks(
            [FallbackTarget(provider="openai", model="openai/fallback")]
        )

        seen = []
        try:
            async for chunk in engine.astream(
                messages=[HumanMessage(content="hello")],
                primary_model="google/primary",
            ):
                seen.append(chunk.content)
        except RoutingStreamInterrupted as exc:
            assert "route-" in exc.correlation_id
        else:
            raise AssertionError("visible streams must not fall back after failure")

        assert seen == ["partial"]
        assert fallback.calls == []
        attempts = store.list_attempts(limit=10, offset=0)
        assert attempts[-1].outcome == "interrupted"
        assert attempts[-1].failure_kind == "server"

    asyncio.run(scenario())


def test_stream_retries_an_empty_reply_and_says_what_is_missing(tmp_path) -> None:
    from agent.llm.routing.engine import EMPTY_REPLY_HINT

    async def scenario() -> None:
        store, engine, adapter, _ = build_engine(tmp_path, openrouter_outcomes=[])
        add_credential(store, "openrouter", "or-key")
        seen = []
        replies = [[], [AIMessageChunk(content="done")]]

        class Model:
            def bind_tools(self, tools):
                return self

            async def astream(self, messages, **kwargs):
                seen.append([getattr(message, "content", "") for message in messages])
                for chunk in replies.pop(0):
                    yield chunk

        adapter.build_model = lambda **kwargs: Model()
        chunks = [chunk async for chunk in engine.astream(
            messages=[HumanMessage(content="hello")], primary_model="google/primary")]
        assert "".join(str(chunk.content) for chunk in chunks) == "done"
        assert EMPTY_REPLY_HINT not in seen[0] and seen[1][-1] == EMPTY_REPLY_HINT

    asyncio.run(scenario())


def test_free_model_falls_back_to_the_free_router_never_to_paid_models(tmp_path):
    store, engine, _, _ = build_engine(tmp_path, openrouter_outcomes=[])
    store.replace_fallbacks([FallbackTarget(provider="openrouter", model="qwen/qwen3.5-35b-a3b"),
                             FallbackTarget(provider="openrouter", model="vendor/other:free")])

    free_plan = [target.model for target in engine.build_plan("nvidia/nemotron-3.5-lightning:free").targets]
    paid_plan = [target.model for target in engine.build_plan("anthropic/claude-fable-5").targets]

    assert free_plan[:3] == ["nvidia/nemotron-3.5-lightning:free", "openrouter/free", "vendor/other:free"]
    assert "qwen/qwen3.5-35b-a3b" not in free_plan
    assert "qwen/qwen3.5-35b-a3b" in paid_plan and "openrouter/free" not in paid_plan


def test_free_models_work_while_the_key_cools_down_after_running_out_of_credits(tmp_path) -> None:
    from datetime import UTC, datetime, timedelta

    from agent.llm.routing.models import CredentialStatus

    async def scenario() -> None:
        store, engine, adapter, _ = build_engine(
            tmp_path,
            openrouter_outcomes=[
                FakeStatusError(402, "Insufficient credits"),
                FakeStatusError(429, "Rate limit exceeded: free-models-per-min"),
                AIMessage(content="free router reply"),
            ],
        )
        add_credential(store, "openrouter", "key-1")
        key = store.list_credentials("openrouter")[0]

        # A paid model runs out of credits: the key cools down for paid models.
        with pytest.raises(Exception):
            await engine.ainvoke(messages=[HumanMessage(content="hi")], primary_model="openai/gpt-5.6-sol")
        assert store.get_credential(key.id).status is CredentialStatus.cooldown

        # A free model still gets the key; its own 429 moves on to the free router.
        result = await engine.ainvoke(messages=[HumanMessage(content="hi")],
                                      primary_model="nvidia/nemotron-3.5-lightning:free")
        assert result.content == "free router reply"
        assert adapter.calls[1:] == [("nvidia/nemotron-3.5-lightning:free", "key-1"), ("openrouter/free", "key-1")]
        # The free reply does not lift the paid cooldown.
        assert store.get_credential(key.id).status is CredentialStatus.cooldown

    asyncio.run(scenario())


def test_paused_key_message_says_why_until_when_and_what_to_do(tmp_path) -> None:
    async def scenario() -> None:
        store, engine, _, _ = build_engine(tmp_path, openrouter_outcomes=[FakeStatusError(402, "Insufficient credits")])
        add_credential(store, "openrouter", "key-1")
        with pytest.raises(Exception):
            await engine.ainvoke(messages=[HumanMessage(content="hi")], primary_model="openai/gpt-5.6-sol")
        with pytest.raises(Exception) as caught:
            await engine.ainvoke(messages=[HumanMessage(content="hi")], primary_model="openai/gpt-5.6-sol")
        message = caught.value.failures[-1].summary
        assert message.startswith("Vellum paused OpenRouter until ")
        assert "ran out of credits" in message and "choose one marked Free" in message

    asyncio.run(scenario())
