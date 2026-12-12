"""Folder membership, persistence and revision-bound destructive actions."""
import json

from agent.app_actions.models import AppActionContext, AppActionRequest
from agent.app_actions.runtime import AppActionRuntime
from agent.conversations.lifecycle import ConversationLifecycle


def setup(tmp_path):
    owner = ConversationLifecycle(path=tmp_path / 'conversations.json')
    owner.save('chat', {'title': 'Chat', 'messages': [{'role': 'user', 'text': 'Keep me'}]})
    runtime = AppActionRuntime(conversation_lifecycle=owner)
    context = AppActionContext(source='ui', invocation_conversation_id='chat')
    def dispatch(action, **arguments):
        return runtime.dispatch(AppActionRequest(action_id=action, arguments=arguments), context)
    return owner, runtime, context, dispatch


def test_project_catalog_survives_saves_and_reload(tmp_path):
    owner, _, _, dispatch = setup(tmp_path)
    created = dispatch('project.create', name='  Research  notes ')
    assert created.status == 'applied', created
    project = created.result['project']
    assert project['name'] == 'Research notes'
    owner.save('another', {'title': 'Other', 'messages': []})
    owner.replace_all(owner.list())
    assert ConversationLifecycle(path=owner.path).projects() == [project]


def test_membership_undo_and_stale_autosave(tmp_path):
    owner, runtime, context, dispatch = setup(tmp_path)
    project = dispatch('project.create', name='Research').result['project']
    stale = owner.get('chat')
    moved = dispatch('conversation.project.set', conversation_id='chat', project_id=project['id'], target_revision=0)
    assert moved.status == 'applied', moved
    owner.save('chat', {**stale, 'messages': [*stale['messages'], {'role': 'assistant', 'text': 'Done'}]})
    assert owner.get('chat')['projectId'] == project['id']
    # An unrelated later write makes undo stale instead of losing the message.
    assert runtime.undo(moved.undo.token, context).status == 'failed'
    removed = dispatch('conversation.project.set', conversation_id='chat', project_id=None)
    assert removed.status == 'applied'
    assert runtime.undo(removed.undo.token, context).status == 'undone'
    assert owner.get('chat')['projectId'] == project['id']


def test_invalid_membership_does_not_mutate(tmp_path):
    owner, _, _, dispatch = setup(tmp_path)
    before = owner.path.read_bytes()
    assert dispatch('conversation.project.set', conversation_id='chat', project_id='missing').status == 'failed'
    assert owner.path.read_bytes() == before


def test_folder_removal_refreshes_existing_conversation_indexes(tmp_path):
    projected = []
    owner = ConversationLifecycle(path=tmp_path/'conversations.json',
        indexer=lambda chat: projected.append((chat['id'],chat.get('projectId'))) or {})
    project = owner.change_project('create', {'name':'Research'})['project']
    owner.save('chat', {'title':'Chat','projectId':project['id'],'messages':[]})
    projected.clear()
    owner.change_project('remove', {'project_id':project['id']})
    assert projected == [('chat',None)]


def test_new_project_chat_uses_normal_draft_navigation(tmp_path):
    owner, _, _, dispatch = setup(tmp_path)
    project = dispatch('project.create', name='Research').result['project']
    result = dispatch('conversation.new', project_id=project['id'])
    assert result.status == 'applied', result
    assert result.result['navigation'] == {'view': 'chat', 'conversation_id': None, 'project_id': project['id']}
    assert len(owner.list()) == 1


def test_remove_requires_confirmation_keeps_messages_and_rejects_stale(tmp_path):
    owner, runtime, context, dispatch = setup(tmp_path)
    project = dispatch('project.create', name='Research').result['project']
    dispatch('conversation.project.set', conversation_id='chat', project_id=project['id'])
    request = AppActionRequest(action_id='project.remove', arguments={'project_id': project['id']})
    pending = runtime.dispatch(request, context)
    assert pending.status == 'confirmation_required', pending
    dispatch('project.update', project_id=project['id'], patch={'name': 'Renamed'})
    assert runtime.confirm(pending.confirmation.token, request, context).status == 'failed'
    pending = runtime.dispatch(request, context)
    assert runtime.confirm(pending.confirmation.token, request, context).status == 'applied'
    assert owner.projects() == []
    assert owner.get('chat')['projectId'] is None
    assert owner.get('chat')['messages'][0]['text'] == 'Keep me'
    assert json.loads(owner.path.read_text())['projects'] == []


def test_project_settings_round_trip_and_merge(tmp_path):
    owner, _, _, dispatch = setup(tmp_path)
    created = dispatch('project.create', name='API', icon='Rocket', goal='Bring p95 under 200 ms',
                       instructions='Use specific examples.')
    assert created.status == 'applied', created
    project = created.result['project']
    assert (project['icon'], project['goal'], project['instructions']) == ('Rocket', 'Bring p95 under 200 ms', 'Use specific examples.')
    assert project['notifications'] == {'enabled': True, 'needs_attention': True, 'main_chat': True, 'thread_done': False, 'sound': False}
    changed = dispatch('project.update', project_id=project['id'],
                       patch={'notifications': {'sound': True}, 'environment': {'mode': 'local', 'folder': str(tmp_path)},
                              'thread_model': 'openrouter/x', 'thread_effort': 'high', 'paused': True})
    assert changed.status == 'applied', changed
    saved = owner.projects()[0]
    assert saved['notifications'] == {'enabled': True, 'needs_attention': True, 'main_chat': True, 'thread_done': False, 'sound': True}
    assert saved['environment']['folder'] == str(tmp_path) and saved['paused'] is True
    assert dispatch('project.update', project_id=project['id'], patch={'revision': 9}).status == 'failed'


def test_project_workspace_files_memory_usage_and_prompt(tmp_path):
    from agent.conversations.project_workspace import ProjectWorkspace, project_for_thread

    owner, _, _, dispatch = setup(tmp_path)
    project = dispatch('project.create', name='Research', instructions='Answer in bullets.').result['project']
    dispatch('conversation.project.set', conversation_id='chat', project_id=project['id'])
    log = tmp_path / 'audit.jsonl'
    log.write_text(json.dumps({'thread_id': 'chat', 'prompt_tokens': 10, 'completion_tokens': 5, 'total_tokens': 15}) + '\n')
    space = ProjectWorkspace(tmp_path / 'projects', lifecycle=lambda: owner, audit_log=log)
    added = space.add_file(project['id'], '../notes.md', b'Releases go out on Tuesdays.')
    assert added['item']['name'] == 'notes.md'
    assert space.file_path(project['id'], added['item']['id']).parent == tmp_path / 'projects' / project['id'] / 'files'
    space.append_memory(project['id'], 'Priya owns the usage charts')
    current = project_for_thread(owner, 'chat')
    prompt = space.prompt_section(current)
    for expected in ('Answer in bullets.', 'Releases go out on Tuesdays.', 'Priya owns the usage charts'):
        assert expected in prompt
    usage = space.usage(project['id'])
    assert usage['totals']['tokens'] == 15 and usage['threads'][0]['id'] == 'chat'
    space.remove(project['id'], added['item']['id'])
    assert owner.projects()[0]['sources'] == []
    assert space.file_path(project['id'], added['item']['id']) is None


def test_main_chat_starts_threads_and_gets_coordinator_prompt(tmp_path):
    from agent.conversations.project_workspace import ProjectWorkspace

    owner, runtime, _, _ = setup(tmp_path)
    project = runtime.dispatch(AppActionRequest(action_id='project.create', arguments={'name': 'Launch'}), AppActionContext(source='ui')).result['project']
    main = 'pjc_' + project['id']
    owner.save(main, {'title': 'Main chat', 'messages': [], 'thread_id': main, 'projectId': project['id']})
    started = runtime.dispatch(AppActionRequest(action_id='project.thread.start', arguments={'title': 'Draft the email', 'task': 'Write the launch email.'}),
                               AppActionContext(source='nlp', invocation_conversation_id=main))
    assert started.status == 'applied', started.message
    thread = started.result['thread']
    assert thread['project_id'] == project['id'] and thread['task'] == 'Write the launch email.' and thread['parent_conversation_id'] == main
    row = next(row for row in owner.list_view() if row['id'] == thread['id'])
    assert row['projectId'] == project['id'] and row['title'] == 'Draft the email'
    space = ProjectWorkspace(tmp_path / 'projects', lifecycle=lambda: owner)
    threads = [row for row in owner.list_view() if row.get('projectId') == project['id'] and not row['id'].startswith('pjc_')]
    prompt = space.prompt_section(owner.projects()[0], coordinator=True, threads=threads)
    assert "start_thread" in prompt and 'Draft the email' in prompt
    runtime.dispatch(AppActionRequest(action_id='project.update', arguments={'project_id': project['id'], 'patch': {'paused': True}}), AppActionContext(source='ui'))
    paused = runtime.dispatch(AppActionRequest(action_id='project.thread.start', arguments={'title': 'x', 'task': 'y'}),
                              AppActionContext(source='nlp', invocation_conversation_id=main))
    assert paused.status != 'applied'
