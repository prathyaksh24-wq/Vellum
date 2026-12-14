"""A project's MEMORY.md changes through project.memory.edit, never the app's global memory."""
from agent.app_actions.models import AppActionContext, AppActionRequest
from agent.app_actions.runtime import AppActionRuntime
from agent.conversations import project_workspace
from agent.conversations.lifecycle import ConversationLifecycle


def setup(tmp_path, monkeypatch, chat='chat'):
    owner = ConversationLifecycle(path=tmp_path / 'conversations.json')
    owner.save('chat', {'title': 'Chat', 'messages': []})
    runtime = AppActionRuntime(conversation_lifecycle=owner)
    monkeypatch.setattr(project_workspace, 'default_workspace',
                        lambda: project_workspace.ProjectWorkspace(tmp_path / 'projects', lifecycle=lambda: owner))
    def dispatch(action, conversation=chat, **arguments):
        context = AppActionContext(source='ui', invocation_conversation_id=conversation)
        return runtime.dispatch(AppActionRequest(action_id=action, arguments=arguments), context)
    made = dispatch('project.create', name='yt')
    assert made.status == 'applied', made.message
    return owner, dispatch, made.result['target_id']


def test_note_lands_in_that_projects_memory_file(tmp_path, monkeypatch):
    _, dispatch, project_id = setup(tmp_path, monkeypatch)
    done = dispatch('project.memory.edit', project_id=project_id, note='releases go out on Tuesdays')
    assert done.status == 'applied', done.message
    text = (tmp_path / 'projects' / project_id / 'MEMORY.md').read_text('utf-8')
    assert text.startswith('# Project memory') and 'releases go out on Tuesdays' in text


def test_from_the_projects_main_chat_it_finds_the_project(tmp_path, monkeypatch):
    _, dispatch, project_id = setup(tmp_path, monkeypatch)
    done = dispatch('project.memory.edit', conversation='pjc_' + project_id, note='hi')
    assert done.status == 'applied', done.message
    assert 'hi' in (tmp_path / 'projects' / project_id / 'MEMORY.md').read_text('utf-8')


def test_text_replaces_the_file(tmp_path, monkeypatch):
    _, dispatch, project_id = setup(tmp_path, monkeypatch)
    dispatch('project.memory.edit', project_id=project_id, note='old')
    dispatch('project.memory.edit', project_id=project_id, text='# Project: yt\n- new\n')
    assert (tmp_path / 'projects' / project_id / 'MEMORY.md').read_text('utf-8') == '# Project: yt\n- new\n'


def test_outside_a_project_it_refuses(tmp_path, monkeypatch):
    _, dispatch, _ = setup(tmp_path, monkeypatch)
    assert dispatch('project.memory.edit', note='x').status != 'applied'
