"""Reuse observed reads inside one user turn, through the existing ToolNode.

No cross-turn cache, mutation replay or additional tool execution owner.
"""
from __future__ import annotations

import asyncio
import json
from typing import Any

from langchain_core.messages import ToolMessage
from langchain_core.runnables import RunnableLambda
from langgraph.prebuilt import ToolNode


def _has_action(value: Any, depth: int = 0) -> bool:
    if depth > 8:
        return True
    if isinstance(value, dict):
        if any(child and (key in {'action', 'action_request', 'pending_action', 'playback_request'} or
                          'receipt' in key or 'confirmation' in key) for key, child in value.items()):
            return True
        return any(_has_action(item, depth + 1) for item in value.values())
    if isinstance(value, list):
        return any(_has_action(item, depth + 1) for item in value)
    return False


def reusable_result(message: ToolMessage, *, delegation: bool = False) -> bool:
    from agent.tools.registry import tool_result_failed
    if tool_result_failed(message):
        return False
    try:
        value = json.loads(message.content)
    except (ValueError, TypeError):
        return not delegation
    if isinstance(value, dict) and (value.get('error') or value.get('ok') is False or
            value.get('status') in {'error', 'failed', 'blocked', 'unavailable'}):
        return False
    if _is_lookup(message.name):
        return True
    return not _has_action(value) and (not delegation or isinstance(value, dict) and value.get('status') == 'answered')


REPEATED = '\n\n[You already made this exact call in this turn; nothing new came back. Do not repeat it: use the result, try a different tool, or go on to the next thing the user asked for.]'
# Lookups whose results describe tools, so words such as "action" in them are not actions.
_LOOKUPS = ('tool_search', 'tool_describe', 'harness_inspect')


def _is_lookup(name) -> bool:
    return str(name) in _LOOKUPS or str(name).endswith(('_mcp_catalog', '_mcp_describe'))


def repeated_read_batch(state: dict) -> bool:
    """The model asked again for what it already had, three times in this turn.

    Once is a slip: ending there dropped the rest of a message with several
    requests ("send it to Slack and mail") over one repeated lookup.
    """
    batches, current = [], []
    for message in reversed(state.get('messages', [])):
        if message.type == 'tool':
            current.append(bool(message.additional_kwargs.get('vellum_reused_read')))
            continue
        if current:
            batches.append(all(current))
            current = []
        if message.type == 'human':
            break
    if current:
        batches.append(all(current))
    return bool(batches) and batches[0] and sum(batches) >= 3


# Results longer than this enter the prompt as a preview plus their evidence id.
MAX_RESULT_CHARS = 16_000
PREVIEW_CHARS = 12_000
# Short results survive compaction whole inside the digest excerpt.
STORE_MIN_CHARS = 1_200


def keep_evidence(messages, thread_id):
    """Keep tool results retrievable after they are trimmed or compacted away.

    Claims evidence captured inside connector calls for this conversation,
    saves other substantial results, and bounds oversized ones to a preview.
    Storage failures leave the result exactly as it was.
    """
    if not thread_id:
        return messages
    from agent.conversations.evidence import EVIDENCE_ID, evidence_store
    try:
        store = evidence_store()
        kept = []
        for message in messages:
            content = message.content if isinstance(message.content, str) else ''
            if not content or message.additional_kwargs.get('vellum_evidence_id') or message.name == 'conversation_history':
                kept.append(message)
                continue
            referenced = EVIDENCE_ID.findall(content)
            store.claim(referenced, thread_id)
            evidence_id = referenced[0] if referenced else None
            update = {}
            if evidence_id is None and len(content) > STORE_MIN_CHARS:
                evidence_id = store.put(content, tool=message.name or '', thread_id=thread_id)
                if len(content) > MAX_RESULT_CHARS:
                    update['content'] = json.dumps({
                        'incomplete': True, 'evidence_id': evidence_id, 'total_chars': len(content),
                        'notice': 'Result exceeded the per-result budget; this is its beginning. Page the full '
                                  'original with conversation_history(evidence_id=...), or pass query to find a passage.',
                        'excerpt': content[:PREVIEW_CHARS]}, ensure_ascii=False)
            if evidence_id:
                update['additional_kwargs'] = {**message.additional_kwargs, 'vellum_evidence_id': evidence_id}
            kept.append(message.model_copy(update=update) if update else message)
        return kept
    except Exception:  # noqa: BLE001 - evidence keeping must never break a tool round
        return messages


def _tool_error_message(exc: Exception) -> str:
    return json.dumps({"ok": False, "error": f"{type(exc).__name__}: {str(exc)[:500]}",
                       "next_step": "Check the tool's argument schema, correct the call and retry, or explain the failure."})


def reuse_tool_node(tools, *, before_call=None):
    # A failing tool becomes an error result the model can correct (wrong or
    # missing arguments, a provider error) instead of ending the whole turn.
    node = ToolNode(tools, handle_tool_errors=_tool_error_message)
    by_name = {tool.name: tool for tool in tools}

    def key(call):
        from agent.tools.tool_search import unwrap_bridge_call
        name, arguments = unwrap_bridge_call(call['name'], call.get('args') or {})
        return name, json.dumps(arguments, sort_keys=True, ensure_ascii=False, default=str)

    def is_read(call):
        tool = by_name.get(key(call)[0])
        if _is_lookup(key(call)[0]):
            return True
        metadata = (getattr(tool, 'metadata', None) or {})
        if 'vellum_access' in metadata:
            return metadata['vellum_access'] == 'read'
        return metadata.get('read_only') is True

    def _repaired(call):
        from agent.graph.tool_args import coerce_tool_args, repair_tool_args
        tool = by_name.get(call['name'])
        args = call.get('args') or {}
        fixed = coerce_tool_args(tool, repair_tool_args(tool, args))
        return call if fixed == args else {**call, 'args': fixed}

    def plan(state):
        messages = state['messages']
        cache, calls, unsafe = {}, {}, set()
        for message in messages[:-1]:
            if message.type == 'human':
                cache, calls, unsafe = {}, {}, set()
            elif message.type == 'ai':
                batch = list(message.tool_calls)
                if any(not is_read(call) for call in batch):
                    cache.clear()
                    unsafe.update(call['id'] for call in batch)
                calls.update((call['id'], call) for call in batch)
            elif message.type == 'tool':
                call = calls.get(message.tool_call_id)
                if call and message.tool_call_id not in unsafe:
                    delegation = key(call)[0] == 'delegate_to_agent'
                    if reusable_result(message, delegation=delegation):
                        cache[key(call)] = message
                    else:
                        cache.clear()
        requested = list(messages[-1].tool_calls)
        batch_read = all(is_read(call) for call in requested)
        pending, reused, aliases, first = [], {}, {}, {}
        for call in requested:
            error = before_call(state, call) if before_call else None
            if error:
                reused[call['id']] = ToolMessage(content=json.dumps({'ok': False, 'error': error}),
                    tool_call_id=call['id'], name=call['name'], status='error')
                continue
            identity = key(call)
            if batch_read and identity in cache:
                reused[call['id']] = cache[identity]
            elif batch_read and identity in first and identity[0] != 'delegate_to_agent':
                aliases[call['id']] = first[identity]
            else:
                pending.append(_repaired(call))
                first[identity] = call['id']
        subset = {**state, 'messages': [*messages[:-1], messages[-1].model_copy(update={'tool_calls': pending})]}
        return requested, subset, reused, aliases

    def finish(requested, result, reused, aliases, config=None):
        outputs = {message.tool_call_id: message for message in result.get('messages', [])}
        for target, source in aliases.items():
            # Unknown/failed/delegated writes are not memoized across rounds.
            reused[target] = outputs[source]
        for call in requested:
            if call['id'] in reused:
                old = reused[call['id']]
                if old.status != 'error' and call['id'] not in aliases and not str(old.content).endswith(REPEATED):
                    old = old.model_copy(update={'content': str(old.content) + REPEATED})
                outputs[call['id']] = old.model_copy(update={'id': None, 'name': call['name'],
                    'tool_call_id': call['id'], 'additional_kwargs': {**old.additional_kwargs,
                        **({'vellum_reused_read': True} if old.status != 'error' else {})}})
        messages=[]
        for call in requested:
            message=outputs[call['id']]
            if is_read(call) and reusable_result(message):
                message=message.model_copy(update={'additional_kwargs':{**message.additional_kwargs,'vellum_read_only':True}})
            messages.append(message)
        thread_id = str(((config or {}).get('configurable') or {}).get('thread_id') or '')
        return {'messages': keep_evidence(messages, thread_id)}

    def invoke(state, config):
        requested, subset, reused, aliases = plan(state)
        result = node.invoke(subset, config) if subset['messages'][-1].tool_calls else {'messages': []}
        return finish(requested, result, reused, aliases, config)

    async def ainvoke(state, config):
        requested, subset, reused, aliases = plan(state)
        result = await node.ainvoke(subset, config) if subset['messages'][-1].tool_calls else {'messages': []}
        return await asyncio.to_thread(finish, requested, result, reused, aliases, config)

    return RunnableLambda(invoke, afunc=ainvoke)
