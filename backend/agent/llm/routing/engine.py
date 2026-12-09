from __future__ import annotations

from collections.abc import Awaitable, Callable, Sequence
import asyncio
from dataclasses import dataclass
import time
from typing import Any, Protocol
from uuid import uuid4

from agent.llm.routing.adapters import classify_provider_exception
from agent.llm.routing.models import (
    CredentialStatus,
    CredentialRecord,
    FailureKind,
    FallbackTarget,
    OPENROUTER_DEFAULT_PROVIDER_ORDER,
    ProviderRoutingPolicy,
    ProviderFailure,
    RoutingStreamInterrupted,
    RoutingAttempt,
    RoutingTerminalError,
    merge_policy,
    provider_for_model,
)
from agent.llm.openrouter_catalog import is_free_model
from agent.llm.routing.pool import CredentialPool, CredentialPoolExhausted
from agent.llm.routing.store import RoutingStore


class SecretResolverProtocol(Protocol):
    def resolve(self, credential: CredentialRecord) -> str: ...


class ProviderAdapterProtocol(Protocol):
    def build_model(self, **kwargs: Any): ...


@dataclass(frozen=True)
class AttemptPlan:
    correlation_id: str
    targets: tuple[FallbackTarget, ...]


EMPTY_REPLY_RETRIES = 2
EMPTY_REPLY_HINT = ("Your previous reply was empty. Continue now: call the next tool the task needs, "
                    "or answer the user in plain text.")


_FREE_MODEL_LIMITS = frozenset({FailureKind.billing, FailureKind.plan_exhausted, FailureKind.rate_limit})


class RoutingEngine:
    def __init__(
        self,
        *,
        store: RoutingStore,
        pool: CredentialPool,
        secret_resolver: SecretResolverProtocol,
        adapters: dict[str, ProviderAdapterProtocol],
        max_targets: int = 4,
        max_transient_retries: int = 2,
        async_sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
        jitter: Callable[[], float] = lambda: 0.0,
        monotonic: Callable[[], float] = time.perf_counter,
    ) -> None:
        self.store = store
        self.pool = pool
        self.secret_resolver = secret_resolver
        self.adapters = adapters
        self.max_targets = max_targets
        # OpenRouter models that no host in the strict provider allowlist serves.
        self._relaxed_route_models: set[str] = set()
        self.max_transient_retries = max_transient_retries
        self.async_sleep = async_sleep
        self.jitter = jitter
        self.monotonic = monotonic

    def _record_attempt(self, attempt: RoutingAttempt) -> None:
        try:
            self.store.record_attempt(attempt)
        except Exception:
            pass

    def _primary_provider(self, model: str) -> str:
        """Route explicit local IDs locally and keep cloud catalog IDs on OpenRouter.

        A vendor namespace such as ``openai/`` identifies the model inside
        OpenRouter; it does not authorize a native vendor API call. Native
        adapters must be selected explicitly with ``primary_provider``.
        """
        return provider_for_model(model)

    def build_plan(self, primary_model: str, primary_provider: str | None = None) -> AttemptPlan:
        from agent.profiles.execution import get_profile_execution
        from agent.profiles.policy import get_active_profile_policy
        from agent.privacy.disclosure import DisclosureBlocked
        policy = get_active_profile_policy()
        if get_profile_execution() is not None and policy is not None and policy.source_egress == "local" and (primary_provider or self._primary_provider(primary_model)) != "ollama":
            raise DisclosureBlocked("This specialist profile permits local inference only")
        primary = FallbackTarget(
            provider=primary_provider or self._primary_provider(primary_model),
            model=primary_model,
        )
        targets = [primary]
        from agent.llm.openrouter_catalog import FREE_ROUTER_ID, is_free_model

        free = primary.provider == "openrouter" and is_free_model(primary.model)
        if free and primary.model != FREE_ROUTER_ID:
            # Free models are often rate-limited; OpenRouter's free router picks
            # another free model instead of failing the turn.
            targets.append(FallbackTarget(provider="openrouter", model=FREE_ROUTER_ID))
        for fallback in self.store.list_fallbacks():
            if primary.provider == "ollama" and fallback.provider != "ollama":
                continue
            if free and not (fallback.provider == "ollama" or is_free_model(fallback.model)):
                # A free chat never falls back to a model that spends credits.
                continue
            if fallback.identity != primary.identity:
                targets.append(fallback)
        return AttemptPlan(
            correlation_id=f"route-{uuid4().hex}",
            targets=tuple(targets[: self.max_targets]),
        )

    def _no_usable_key_summary(self, target: FallbackTarget) -> str:
        """Why no saved key can serve this model, in words the user can act on."""
        from datetime import UTC, datetime

        name = {"openrouter": "OpenRouter", "openai": "OpenAI", "ollama": "Local models"}.get(
            target.provider, target.provider)
        credentials = self.store.list_credentials(target.provider)
        if target.provider == "ollama":
            return "Local models are not available. Start Ollama, or pick a cloud model"
        if not credentials:
            return f"{name} is not connected. Add its API key in Settings"
        if all(item.status is CredentialStatus.invalid for item in credentials):
            return f"{name} did not accept your API key. Check or replace the key in Settings"
        cooling = [item for item in credentials if item.status is CredentialStatus.cooldown and item.cooldown_until]
        if not cooling:
            return f"{name} has no usable API key right now. Check the key in Settings"
        until = min(item.cooldown_until for item in cooling)
        if until.tzinfo is None:
            until = until.replace(tzinfo=UTC)
        local = until.astimezone()
        when = local.strftime("%I:%M %p").lstrip("0")
        if local.date() != datetime.now().astimezone().date():
            when = local.strftime("%A ") + when
        kind = str(self.store.last_pause_reason(target.provider) or "")
        reason = {
            "billing": "your account ran out of credits",
            "plan_exhausted": "your account reached its usage limit",
            "rate_limit": "it kept getting rate-limited",
        }.get(kind, "it kept failing")
        message = f"Vellum paused {name} until {when} because {reason}"
        if target.provider == "openrouter" and not is_free_model(target.model):
            message += ". Free models still work: open the model picker and choose one marked Free"
        return message

    @staticmethod
    def _relaxed_openrouter_policy():
        return ProviderRoutingPolicy(
            order=list(OPENROUTER_DEFAULT_PROVIDER_ORDER),
            require_parameters=False,
            allow_fallbacks=True,
            data_collection="deny",
            zdr=True,
        )

    async def ainvoke(
        self,
        *,
        request_timeout: float | None = None,
        **kwargs: Any,
    ):
        if request_timeout is None:
            return await self._ainvoke(**kwargs)
        timeout = float(request_timeout)
        if not 0 < timeout <= 300:
            raise ValueError("Request timeout must be between zero and 300 seconds")
        # One deadline covers credential waits, all retries and fallbacks.
        # A caller that allows a long answer (a Books summary over many passages)
        # lets one slow cloud attempt use it instead of the default 30-second cut.
        return await asyncio.wait_for(self._ainvoke(attempt_timeout=timeout, **kwargs), timeout=timeout)

    async def _ainvoke(
        self,
        *,
        messages: Sequence[Any],
        primary_model: str,
        primary_provider: str | None = None,
        tools: Sequence[Any] = (),
        temperature: float = 0.3,
        max_tokens: int = 2048,
        thread_id: str = "background",
        reasoning_mode: Any = None,
        context_role: str = "specialist",
        attempt_timeout: float | None = None,
        **kwargs: Any,
    ):
        plan = self.build_plan(primary_model, primary_provider)
        failures: list[ProviderFailure] = []
        attempt_number = 0

        for fallback_index, target in enumerate(plan.targets):
            adapter = self.adapters.get(target.provider)
            if adapter is None:
                failures.append(
                    ProviderFailure(
                        kind=FailureKind.model_unavailable,
                        summary="provider adapter is unavailable",
                    )
                )
                continue

            from agent.llm.context import context_budget, fit_context
            effective_max_tokens = self._effective_max_tokens(max_tokens, reasoning_mode)
            budget = context_budget(target.model, role=context_role, output_tokens=effective_max_tokens,
                                    transport_limit=getattr(adapter, "context_length", None))
            projection = fit_context(messages, tools, budget, min_output=max_tokens)
            # Overflow recovery may give back reasoning reserve; never generate past it.
            effective_max_tokens = min(effective_max_tokens, projection.report["output_reserved"])

            preferred_id: str | None = None
            transient_retries = 0
            malformed_retries = 0
            retry_without_tools = False
            # Models whose strict route already failed start on the wider route.
            retry_relaxed_policy = target.model in self._relaxed_route_models

            while True:
                try:
                    lease = await self.pool.lease(
                        target.provider,
                        target.model,
                        preferred_id=preferred_id,
                    )
                except CredentialPoolExhausted:
                    failures.append(
                        ProviderFailure(
                            kind=FailureKind.auth,
                            summary=self._no_usable_key_summary(target),
                        )
                    )
                    break

                credential = self.store.get_credential(lease.credential_id)
                if credential is None:
                    await self.pool.release(lease)
                    failures.append(
                        ProviderFailure(
                            kind=FailureKind.auth,
                            summary="credential metadata is unavailable",
                        )
                    )
                    break

                attempt_number += 1
                started = self.monotonic()
                try:
                    secret = self.secret_resolver.resolve(credential)
                    policy = None
                    if target.provider == "openrouter":
                        policy = (
                            self._relaxed_openrouter_policy()
                            if retry_relaxed_policy
                            else merge_policy(
                                self.store.get_global_policy(),
                                self.store.get_model_policy(target.model),
                            )
                        )
                    model = adapter.build_model(
                        target=target,
                        thread_id=thread_id,
                        secret=secret,
                        temperature=temperature,
                        policy=policy,
                        max_tokens=effective_max_tokens,
                        reasoning_mode=reasoning_mode,
                        **({"context_length": self._ollama_window(target, budget), **self._thinking_options(target.model)} if target.provider == "ollama" else {}),
                        **({"attempt_timeout": attempt_timeout} if target.provider == "openrouter" and attempt_timeout else {}),
                    )
                    attempt_tools = () if retry_without_tools else tools
                    if attempt_tools:
                        model = model.bind_tools(list(tools))
                    options = adapter.invocation_kwargs(kwargs) if callable(getattr(adapter, "invocation_kwargs", None)) else kwargs
                    result = await model.ainvoke(projection.messages, **options)
                    has_content = bool(getattr(result, "content", None))
                    has_tool_calls = bool(getattr(result, "tool_calls", None))
                    if not has_content and not has_tool_calls:
                        failure = ProviderFailure(
                            kind=FailureKind.malformed_response,
                            summary="The model sent a reply Vellum could not read. Try again, or pick another model",
                        )
                    else:
                        result.response_metadata = {**getattr(result, "response_metadata", {}),
                                                    "vellum_context": projection.report}
                        await self.pool.mark_success(lease)
                        self._record_attempt(
                            RoutingAttempt(
                                correlation_id=plan.correlation_id,
                                thread_id=thread_id,
                                model=target.model,
                                api_provider=target.provider,
                                inference_provider=str(getattr(result, "response_metadata", {}).get("provider") or "") or None,
                                credential_fingerprint=credential.fingerprint,
                                attempt_number=attempt_number,
                                fallback_index=fallback_index,
                                outcome="success",
                                latency_ms=(self.monotonic() - started) * 1000,
                            )
                        )
                        return result
                except asyncio.CancelledError:
                    await self.pool.release(lease)
                    raise
                except Exception as exc:
                    failure = classify_provider_exception(exc)

                failures.append(failure)
                self._record_attempt(
                    RoutingAttempt(
                        correlation_id=plan.correlation_id,
                        thread_id=thread_id,
                        model=target.model,
                        api_provider=target.provider,
                        credential_fingerprint=credential.fingerprint,
                        attempt_number=attempt_number,
                        fallback_index=fallback_index,
                        outcome="failure",
                        failure_kind=failure.kind,
                        status_code=failure.status_code,
                        latency_ms=max(0.0, (self.monotonic() - started) * 1000),
                    )
                )

                if failure.kind in _FREE_MODEL_LIMITS and is_free_model(target.model):
                    # A free model's limit belongs to that model or the free tier, not
                    # the key: leave the key usable for other models and move on to the
                    # next target (the free router).
                    await self.pool.release(lease)
                    break
                if failure.kind is FailureKind.auth:
                    await self.pool.mark_auth_invalid(lease)
                    preferred_id = None
                    continue
                if failure.kind in {FailureKind.billing, FailureKind.plan_exhausted}:
                    await self.pool.mark_billing_exhausted(lease)
                    preferred_id = None
                    continue
                if failure.kind is FailureKind.rate_limit:
                    rotate = await self.pool.mark_generic_429(lease)
                    preferred_id = None if rotate else credential.id
                    delay = failure.retry_after_seconds or 0.0
                    if not rotate and delay:
                        await self.async_sleep(delay)
                    continue
                if failure.kind in {FailureKind.model_unavailable, FailureKind.route_unavailable}:
                    await self.pool.release(lease)
                    # A strict provider allowlist can exclude every host of a model
                    # (OpenAI models are not served by the default open-weight hosts).
                    # Widen the route first and keep the tools: a reply without its
                    # tools cannot act, and the model then says its tools are missing.
                    if (
                        failure.kind is FailureKind.route_unavailable
                        and target.provider == "openrouter"
                        and not retry_relaxed_policy
                    ):
                        retry_relaxed_policy = True
                        self._relaxed_route_models.add(target.model)
                        preferred_id = credential.id
                        continue
                    if failure.kind is FailureKind.route_unavailable and tools and not retry_without_tools:
                        retry_without_tools = True
                        preferred_id = credential.id
                        continue
                    break
                if failure.kind is FailureKind.invalid_request:
                    await self.pool.release(lease)
                    raise RoutingTerminalError(
                        correlation_id=plan.correlation_id,
                        failures=failures,
                    )
                if failure.kind is FailureKind.malformed_response:
                    await self.pool.release(lease)
                    if malformed_retries < 1:
                        malformed_retries += 1
                        preferred_id = credential.id
                        continue
                    break
                if failure.kind in {FailureKind.timeout, FailureKind.network, FailureKind.server}:
                    await self.pool.release(lease)
                    if transient_retries < self.max_transient_retries:
                        delay = failure.retry_after_seconds
                        if delay is None:
                            delay = min(8.0, (2**transient_retries) + self.jitter())
                        transient_retries += 1
                        preferred_id = credential.id
                        await self.async_sleep(delay)
                        continue
                    break

                await self.pool.release(lease)
                break

        raise RoutingTerminalError(
            correlation_id=plan.correlation_id,
            failures=failures,
        )

    @staticmethod
    def _ollama_window(target: FallbackTarget, budget: Any) -> int:
        """The num_ctx Ollama gets: chat's window for the model, never a smaller budget.

        A specialist's 16k budget at num_ctx 16384 made Ollama unload the chat
        copy and reload the model on every delegation, and again when chat
        resumed. The budget still bounds the projected prompt (fit_context).
        """
        from agent.llm.context import local_load_window
        try:
            return max(int(budget.window), local_load_window(target.model))
        except Exception:  # noqa: BLE001 - sizing unavailable: the budget alone is still safe
            return int(budget.window)

    @staticmethod
    def _thinking_options(model_id: str) -> dict[str, bool]:
        from agent.llm.providers import get_provider_registry
        capabilities = get_provider_registry().model_capabilities(model_id)
        return {'thinking_capable': 'thinking' in capabilities,
                'thinking_by_default': 'thinking_by_default' in capabilities}

    @staticmethod
    def _visible_chunk(chunk: Any) -> bool:
        return bool(
            getattr(chunk, "content", None)
            or getattr(chunk, "tool_calls", None)
            or getattr(chunk, "tool_call_chunks", None)
            or getattr(chunk, "additional_kwargs", {}).get("reasoning_content")
        )

    @staticmethod
    def _effective_max_tokens(max_tokens: int, reasoning_mode: Any) -> int:
        if reasoning_mode is None:
            return max_tokens
        from agent.llm.reasoning import reasoning_profile

        profile = reasoning_profile(reasoning_mode)
        if profile is None:
            return max_tokens
        return profile.scaled_max_tokens(max_tokens)

    async def astream(
        self,
        *,
        messages: Sequence[Any],
        primary_model: str,
        primary_provider: str | None = None,
        tools: Sequence[Any] = (),
        temperature: float = 0.3,
        max_tokens: int = 2048,
        thread_id: str = "background",
        reasoning_mode: Any = None,
        context_role: str = "specialist",
        **kwargs: Any,
    ):
        plan = self.build_plan(primary_model, primary_provider)
        failures: list[ProviderFailure] = []
        attempt_number = 0

        for fallback_index, target in enumerate(plan.targets):
            adapter = self.adapters.get(target.provider)
            if adapter is None:
                failures.append(
                    ProviderFailure(
                        kind=FailureKind.model_unavailable,
                        summary="provider adapter is unavailable",
                    )
                )
                continue

            from agent.llm.context import context_budget, fit_context
            effective_max_tokens = self._effective_max_tokens(max_tokens, reasoning_mode)
            budget = context_budget(target.model, role=context_role, output_tokens=effective_max_tokens,
                                    transport_limit=getattr(adapter, "context_length", None))
            projection = fit_context(messages, tools, budget, min_output=max_tokens)
            # Overflow recovery may give back reasoning reserve; never generate past it.
            effective_max_tokens = min(effective_max_tokens, projection.report["output_reserved"])

            preferred_id: str | None = None
            transient_retries = 0
            empty_retries = 0
            retry_without_tools = False
            # Models whose strict route already failed start on the wider route.
            retry_relaxed_policy = target.model in self._relaxed_route_models
            while True:
                try:
                    lease = await self.pool.lease(
                        target.provider,
                        target.model,
                        preferred_id=preferred_id,
                    )
                except CredentialPoolExhausted:
                    failures.append(
                        ProviderFailure(
                            kind=FailureKind.auth,
                            summary=self._no_usable_key_summary(target),
                        )
                    )
                    break

                credential = self.store.get_credential(lease.credential_id)
                if credential is None:
                    await self.pool.release(lease)
                    break

                visible = False
                buffered: list[Any] = []
                last_chunk = None
                attempt_number += 1
                started = self.monotonic()
                try:
                    secret = self.secret_resolver.resolve(credential)
                    policy = None
                    if target.provider == "openrouter":
                        policy = (
                            self._relaxed_openrouter_policy()
                            if retry_relaxed_policy
                            else merge_policy(
                                self.store.get_global_policy(),
                                self.store.get_model_policy(target.model),
                            )
                        )
                    model = adapter.build_model(
                        target=target,
                        thread_id=thread_id,
                        secret=secret,
                        temperature=temperature,
                        policy=policy,
                        max_tokens=effective_max_tokens,
                        reasoning_mode=reasoning_mode,
                        **({"context_length": self._ollama_window(target, budget), **self._thinking_options(target.model)} if target.provider == "ollama" else {}),
                    )
                    attempt_tools = () if retry_without_tools else tools
                    if attempt_tools:
                        model = model.bind_tools(list(tools))
                    options = adapter.invocation_kwargs(kwargs) if callable(getattr(adapter, "invocation_kwargs", None)) else kwargs
                    attempt_messages = list(projection.messages)
                    if empty_retries:
                        # The same prompt tends to give the same empty reply; say what is missing.
                        from langchain_core.messages import SystemMessage
                        attempt_messages.append(SystemMessage(content=EMPTY_REPLY_HINT))
                    async for chunk in model.astream(attempt_messages, **options):
                        last_chunk = chunk
                        if not visible and not self._visible_chunk(chunk):
                            buffered.append(chunk)
                            continue
                        if not visible:
                            visible = True
                            for pending in buffered:
                                yield pending
                            buffered.clear()
                        yield chunk
                    if not visible:
                        import logging
                        logging.getLogger(__name__).warning(
                            "empty model reply from %s: chunks=%d metadata=%s invalid_tool_calls=%s",
                            target.model, len(buffered),
                            str(getattr(last_chunk, "response_metadata", {}))[:300],
                            str(getattr(last_chunk, "invalid_tool_calls", None))[:300])
                        failure = ProviderFailure(
                            kind=FailureKind.malformed_response,
                            summary="The model sent a reply Vellum could not read. Try again, or pick another model",
                        )
                        await self.pool.release(lease)
                        failures.append(failure)
                        self._record_attempt(
                            RoutingAttempt(
                                correlation_id=plan.correlation_id,
                                thread_id=thread_id,
                                model=target.model,
                                api_provider=target.provider,
                                credential_fingerprint=credential.fingerprint,
                                attempt_number=attempt_number,
                                fallback_index=fallback_index,
                                outcome="failure",
                                failure_kind=failure.kind,
                                latency_ms=(self.monotonic() - started) * 1000,
                            )
                        )
                        # Local models sometimes return an empty reply (only hidden
                        # thinking). Retry it before failing the user's turn.
                        if empty_retries < EMPTY_REPLY_RETRIES:
                            empty_retries += 1
                            failures.pop()
                            preferred_id = credential.id
                            continue
                        break
                    await self.pool.mark_success(lease)
                    self._record_attempt(
                        RoutingAttempt(
                            correlation_id=plan.correlation_id,
                            thread_id=thread_id,
                            model=target.model,
                            api_provider=target.provider,
                            inference_provider=str(getattr(last_chunk, "response_metadata", {}).get("provider") or "") or None,
                            credential_fingerprint=credential.fingerprint,
                            attempt_number=attempt_number,
                            fallback_index=fallback_index,
                            outcome="success",
                            latency_ms=(self.monotonic() - started) * 1000,
                        )
                    )
                    return
                except Exception as exc:
                    failure = classify_provider_exception(exc)

                failures.append(failure)
                self._record_attempt(
                    RoutingAttempt(
                        correlation_id=plan.correlation_id,
                        thread_id=thread_id,
                        model=target.model,
                        api_provider=target.provider,
                        credential_fingerprint=credential.fingerprint,
                        attempt_number=attempt_number,
                        fallback_index=fallback_index,
                        outcome="interrupted" if visible else "failure",
                        failure_kind=failure.kind,
                        status_code=failure.status_code,
                        latency_ms=(self.monotonic() - started) * 1000,
                    )
                )
                if visible:
                    await self.pool.release(lease)
                    raise RoutingStreamInterrupted(
                        correlation_id=plan.correlation_id,
                        failure=failure,
                    ) from None
                if failure.kind in _FREE_MODEL_LIMITS and is_free_model(target.model):
                    # A free model's limit belongs to that model or the free tier, not
                    # the key: leave the key usable for other models and move on to the
                    # next target (the free router).
                    await self.pool.release(lease)
                    break
                if failure.kind is FailureKind.auth:
                    await self.pool.mark_auth_invalid(lease)
                    preferred_id = None
                    continue
                if failure.kind in {FailureKind.billing, FailureKind.plan_exhausted}:
                    await self.pool.mark_billing_exhausted(lease)
                    preferred_id = None
                    continue
                if failure.kind is FailureKind.rate_limit:
                    rotate = await self.pool.mark_generic_429(lease)
                    preferred_id = None if rotate else credential.id
                    if not rotate and failure.retry_after_seconds:
                        await self.async_sleep(failure.retry_after_seconds)
                    continue
                if failure.kind in {FailureKind.model_unavailable, FailureKind.route_unavailable, FailureKind.invalid_request}:
                    await self.pool.release(lease)
                    if failure.kind is FailureKind.invalid_request:
                        raise RoutingTerminalError(
                            correlation_id=plan.correlation_id,
                            failures=failures,
                        )
                    # A strict provider allowlist can exclude every host of a model
                    # (OpenAI models are not served by the default open-weight hosts).
                    # Widen the route first and keep the tools: a reply without its
                    # tools cannot act, and the model then says its tools are missing.
                    if (
                        failure.kind is FailureKind.route_unavailable
                        and target.provider == "openrouter"
                        and not retry_relaxed_policy
                    ):
                        retry_relaxed_policy = True
                        self._relaxed_route_models.add(target.model)
                        preferred_id = credential.id
                        continue
                    if failure.kind is FailureKind.route_unavailable and tools and not retry_without_tools:
                        retry_without_tools = True
                        preferred_id = credential.id
                        continue
                    break
                if failure.kind in {FailureKind.timeout, FailureKind.network, FailureKind.server}:
                    await self.pool.release(lease)
                    if transient_retries < self.max_transient_retries:
                        delay = failure.retry_after_seconds
                        if delay is None:
                            delay = min(8.0, (2**transient_retries) + self.jitter())
                        transient_retries += 1
                        preferred_id = credential.id
                        await self.async_sleep(delay)
                        continue
                else:
                    await self.pool.release(lease)
                break

        raise RoutingTerminalError(
            correlation_id=plan.correlation_id,
            failures=failures,
        )
