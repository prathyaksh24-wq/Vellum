"""The clock lives on user messages, so the prompt before the history stays the same every turn."""
from datetime import datetime
from zoneinfo import ZoneInfo

from langchain_core.messages import AIMessage, HumanMessage

from agent.graph.agent import _with_sent_times, sent_now

ZONE = ZoneInfo("Asia/Kolkata")


def test_saved_times_render_the_same_every_turn_and_the_latest_falls_back_to_now():
    earlier = HumanMessage(content="hi", additional_kwargs={"vellum_sent_at": "2026-12-05T16:40+05:30"})
    unstamped = HumanMessage(content="what time is it?")
    history = [earlier, AIMessage(content="hello"), unstamped]
    turn_one = _with_sent_times(history, datetime(2026, 12, 5, 16, 41, tzinfo=ZONE))
    turn_two = _with_sent_times(history + [AIMessage(content="16:41")], datetime(2026, 12, 5, 17, 2, tzinfo=ZONE))
    assert turn_one[0].content == "[sent Sat 2026-12-05 16:40 IST]\nhi" == turn_two[0].content
    assert turn_one[2].content == "[sent Sat 2026-12-05 16:41 IST]\nwhat time is it?"
    assert turn_one[1].content == "hello"
    assert history[0].content == "hi"  # saved history is untouched


def test_attachments_keep_their_blocks_and_sent_now_is_parseable():
    message = HumanMessage(content=[{"type": "text", "text": "look"}],
                           additional_kwargs={"vellum_sent_at": sent_now()})
    shown = _with_sent_times([message], datetime.now(ZONE))[0]
    assert shown.content[0]["text"].startswith("[sent ") and shown.content[1] == {"type": "text", "text": "look"}
