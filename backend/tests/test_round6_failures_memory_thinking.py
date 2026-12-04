"""Round 6: free-model failures, error wording, earlier-answer recall, local thinking."""
from __future__ import annotations

import pytest

from agent.privacy.scrubber import PrivacyScrubber


@pytest.mark.parametrize("code", [
    "token = self._alias(scope=scope, label=item.label, value=item.value)",
    "password = get_password()",
    'secret = os.environ["X"]',
    "api_key = self.settings.key",
])
def test_code_in_a_pr_diff_is_not_a_secret(code):
    assert not PrivacyScrubber()._regex_detections(code)


@pytest.mark.parametrize("secret", [
    "token=secret-fixture", "password: hunter2xyz", 'api_key = "sk-or-v1-abc123def456"',
    "Authorization: Bearer abcd1234efgh5678ijkl9012",
])
def test_real_secrets_are_still_found(secret):
    assert [d.label for d in PrivacyScrubber()._regex_detections(secret)] == ["SECRET"]


def test_a_long_privacy_explanation_is_reported_not_crashed():
    from agent.llm.routing.adapters import classify_provider_exception
    from agent.privacy.disclosure import DisclosureBlocked
    exc = DisclosureBlocked("sensitive content is blocked from external disclosure")
    exc.explanation = "Vellum didn't send this chat to the cloud model. " + "x" * 600
    failure = classify_provider_exception(exc)
    assert failure.summary.startswith("Vellum didn't send this chat")


def test_an_internal_error_names_what_went_wrong():
    from agent.api import _public_stream_error
    message = _public_stream_error(ValueError("bad thing happened\nFor further information visit x"))
    assert "ValueError: bad thing happened" in message and "partial answer" not in message
    assert "For further" not in message


def test_a_timeout_says_vellum_stopped_waiting():
    from agent.api import _public_stream_error
    message = _public_stream_error(TimeoutError("Model stream timed out after 90 seconds."))
    assert "90 seconds" in message and "stopped waiting" in message


def test_earlier_answers_are_found_by_short_forms():
    from agent.conversations.recall import recall_history
    conversations = [{"id": "old", "messages": [
        {"role": "assistant", "text": "Your most recent pull requests for the Vellum repository are #260, #259."}]}]
    found = recall_history(conversations, thread_id="new", query="do you have my last 5 PRs", scope="previous")
    assert found["messages"] and found["messages"][0]["conversation_id"] == "old"


def test_a_thinking_local_model_thinks_by_default():
    from agent.llm.routing.adapters import OllamaAdapter
    from agent.llm.routing.models import FallbackTarget
    adapter = OllamaAdapter(base_url="http://localhost:11434", request_timeout=5, context_length=8192, batch_size=512)
    target = FallbackTarget(provider="ollama", model="ollama/gemma4:12b")
    assert adapter.build_model(target=target, secret="", temperature=0.2, thinking_capable=True).reasoning is True
    assert not adapter.build_model(target=target, secret="", temperature=0.2, thinking_capable=False).reasoning
