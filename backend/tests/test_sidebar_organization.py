"""Sidebar sections, saved folders, other machines and a chat's folder."""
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


def test_sections_hold_chats_and_survive_reload(tmp_path):
    owner, runtime, context, dispatch = setup(tmp_path)
    created = dispatch('sidebar.section.create', name='  Vellum   Memory ')
    assert created.status == 'applied', created
    section = created.result['section']
    assert section['name'] == 'Vellum Memory'
    moved = dispatch('conversation.section.set', conversation_id='chat', section_id=section['id'])
    assert moved.status == 'applied', moved
    assert owner.get('chat')['sectionId'] == section['id']
    assert owner.get('chat')['messages'][0]['text'] == 'Keep me'
    assert dispatch('sidebar.section.update', section_id=section['id'], collapsed=True, name='Memory').status == 'applied'
    reloaded = ConversationLifecycle(path=owner.path).sidebar()
    assert reloaded['sections'] == [{'id': section['id'], 'name': 'Memory', 'collapsed': True}]
    # A save from the UI keeps the sidebar.
    owner.save('chat', owner.get('chat'))
    assert ConversationLifecycle(path=owner.path).sidebar()['sections'][0]['name'] == 'Memory'
    assert dispatch('sidebar.section.remove', section_id=section['id']).status == 'applied'
    assert owner.get('chat').get('sectionId') is None
    assert owner.get('chat')['messages'][0]['text'] == 'Keep me'


def test_section_move_undo_and_unknown_section(tmp_path):
    owner, runtime, context, dispatch = setup(tmp_path)
    section = dispatch('sidebar.section.create', name='Chess').result['section']
    assert dispatch('conversation.section.set', conversation_id='chat', section_id='missing').status == 'failed'
    moved = dispatch('conversation.section.set', conversation_id='chat', section_id=section['id'])
    assert runtime.undo(moved.undo.token, context).status == 'undone'
    assert owner.get('chat').get('sectionId') is None


def test_chat_folder_points_commands_at_it(tmp_path, monkeypatch):
    owner, _, _, dispatch = setup(tmp_path)
    from agent.plugins import git_worktrees
    trees = git_worktrees.Worktrees(tmp_path / 'trees')
    if trees is not None:
        monkeypatch.setattr(git_worktrees, 'worktrees', lambda: trees)
    work = tmp_path / 'work'
    work.mkdir()
    assert dispatch('conversation.workspace.set', conversation_id='chat', folder=str(tmp_path / 'nope')).status == 'failed'
    done = dispatch('conversation.workspace.set', conversation_id='chat', folder=str(work), environment='local')
    assert done.status == 'applied', done
    assert owner.get('chat')['folder'] == str(work)
    if trees is not None:
        assert trees.chat_folder('chat') == str(work)
    assert dispatch('conversation.workspace.set', conversation_id='chat', environment='machine:none').status == 'failed'


def test_folders_and_machines(tmp_path):
    owner, _, _, dispatch = setup(tmp_path)
    made = dispatch('sidebar.folder.add', path=str(tmp_path / 'new one'), create=True)
    assert made.status == 'applied', made
    assert (tmp_path / 'new one').is_dir()
    assert owner.sidebar()['folders'][0]['name'] == 'new one'
    assert dispatch('sidebar.folder.add', path=str(tmp_path / 'missing')).status == 'failed'
    assert dispatch('sidebar.folder.remove', path=str(tmp_path / 'new one')).status == 'applied'
    assert (tmp_path / 'new one').is_dir()
    machine = dispatch('sidebar.machine.add', name='vellum-computers', host='10.0.0.5', user='me', port=2222)
    assert machine.status == 'applied', machine
    assert dispatch('sidebar.machine.add', host='bad host;rm').status == 'failed'
    mid = machine.result['machine']['id']
    assert dispatch('conversation.workspace.set', conversation_id='chat', environment='machine:' + mid).status == 'applied'
    assert owner.get('chat')['environment'] == 'machine:' + mid


def test_mark_unread(tmp_path):
    owner, _, _, dispatch = setup(tmp_path)
    assert dispatch('conversation.unread.set', conversation_id='chat', unread=True).status == 'applied'
    assert owner.get('chat')['unread'] is True


def test_autosave_keeps_section_folder_and_unread(tmp_path):
    owner, runtime, context, dispatch = setup(tmp_path)
    section = dispatch('sidebar.section.create', name='Work').result['section']
    assert dispatch('conversation.section.set', conversation_id='chat', section_id=section['id']).status == 'applied'
    assert dispatch('conversation.unread.set', conversation_id='chat', unread=True).status == 'applied'
    # A message autosave from an older copy of the chat does not move it out of its section.
    owner.save('chat', {'title': 'Chat', 'messages': [{'role': 'user', 'text': 'Keep me'}, {'role': 'assistant', 'text': 'Hi'}]})
    saved = owner.get('chat')
    assert saved['sectionId'] == section['id'] and saved['unread'] is True
    assert len(saved['messages']) == 2


def test_new_chat_folder_before_first_save(tmp_path, monkeypatch):
    from agent.plugins import git_worktrees
    owner, runtime, context, dispatch = setup(tmp_path)
    trees = git_worktrees.Worktrees(tmp_path / 'trees')
    monkeypatch.setattr(git_worktrees, 'worktrees', lambda: trees, raising=False)
    folder = tmp_path / 'work'
    folder.mkdir()
    receipt = dispatch('conversation.workspace.set', conversation_id='brand-new', folder=str(folder), environment='local')
    assert receipt.status == 'applied', receipt
    assert trees.chat_folder('brand-new') == str(folder)
    # Its first save carries the same folder.
    owner.save('brand-new', {'title': 'New', 'folder': str(folder), 'environment': 'local', 'messages': []})
    assert owner.get('brand-new')['folder'] == str(folder)


def test_new_folder_without_a_path_is_always_named_new_folder(tmp_path, monkeypatch):
    owner, _, _, dispatch = setup(tmp_path)
    monkeypatch.setattr('pathlib.Path.home', lambda: tmp_path)
    (tmp_path / 'Documents').mkdir()
    first = dispatch('sidebar.folder.add', create=True)
    second = dispatch('sidebar.folder.add', create=True)
    assert first.status == 'applied' and second.status == 'applied', (first, second)
    root = tmp_path / 'Documents' / 'Vellum Projects'
    assert (root / 'New folder').is_dir() and (root / '2' / 'New folder').is_dir()
    assert [f['name'] for f in owner.sidebar()['folders'][:2]] == ['New folder', 'New folder']


def test_a_chat_can_have_added_folders(tmp_path, monkeypatch):
    owner, _, _, dispatch = setup(tmp_path)
    from agent.plugins import git_worktrees
    trees = git_worktrees.Worktrees(tmp_path / 'trees')
    monkeypatch.setattr(git_worktrees, 'worktrees', lambda: trees)
    main, docs, notes = tmp_path / 'main', tmp_path / 'docs', tmp_path / 'notes'
    for folder in (main, docs, notes):
        folder.mkdir()
    assert dispatch('conversation.workspace.set', conversation_id='chat', folder=str(main)).status == 'applied'
    added = dispatch('conversation.workspace.set', conversation_id='chat', add_folder=str(docs))
    assert added.status == 'applied', added
    assert dispatch('conversation.workspace.set', conversation_id='chat', add_folder=str(notes)).status == 'applied'
    assert dispatch('conversation.workspace.set', conversation_id='chat', add_folder=str(docs)).status == 'applied'  # no duplicate
    assert owner.get('chat')['folders'] == [str(docs), str(notes)]
    assert git_worktrees.chat_extra_folders('chat') == [str(docs), str(notes)]
    assert trees.chat_folder('chat') == str(main)  # the chat's own folder is unchanged
    assert dispatch('conversation.workspace.set', conversation_id='chat', add_folder=str(main)).status == 'failed'
    assert dispatch('conversation.workspace.set', conversation_id='chat', add_folder=str(tmp_path / 'missing')).status == 'failed'
    assert dispatch('conversation.workspace.set', conversation_id='chat', remove_folder=str(docs)).status == 'applied'
    assert owner.get('chat')['folders'] == [str(notes)]


def test_coding_apps_get_the_added_folders(monkeypatch):
    from agent.cli_engines import protocols
    seen = {}

    class Stub:
        def __init__(self, argv, **_):
            seen['argv'] = argv
    monkeypatch.setattr(protocols, 'LineProcess', Stub)
    app = protocols.App(command=['claude'], env={}, cwd='C:/work')
    turn = protocols.Turn(app=app, model='', prompt=lambda _: '', ask=lambda *_: True, folders=('C:/docs', 'C:/notes'))
    _, cleanup = protocols._claude_spawn(turn)
    cleanup.close()
    argv = seen['argv']
    assert argv[argv.index('--add-dir') + 1] == 'C:/docs' and argv.count('--add-dir') == 2
    plain = protocols.Turn(app=app, model='', prompt=lambda _: '', ask=lambda *_: True)
    assert protocols._codex_signature(turn) != protocols._codex_signature(plain)
    assert protocols._claude_signature(turn) != protocols._claude_signature(plain)
