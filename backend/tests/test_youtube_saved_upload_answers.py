"""Saved upload questions must not fall through to public search."""
import pytest
from agent.agents.youtube import YoutubeAgent
from agent.tools.capabilities.youtube_service import YoutubeCapabilityService


@pytest.mark.parametrize('question',[
    'what did ohnepixel uploaded yesterday',
    'what did ohnePixel upload yesterday?',
    'show uploads from ohnepixel yesterday',
])
def test_creator_upload_day_uses_saved_records_without_search(tmp_path, question):
    calls=[]
    service=YoutubeCapabilityService(search_backend=lambda *_: pytest.fail('Saved upload question reached public search'))
    service.subscription_feed=lambda payload: calls.append(payload) or {
        'configured':True,'uploads':[{'video_id':'abcdefghijk','title':'Saved upload title','creator':'ohnepixel raw',
            'channel_id':'UC'+'a'*22,'url':'https://www.youtube.com/watch?v=abcdefghijk','published_at':'2026-10-11T12:00:00Z'}],
        'date':'2026-10-11','timezone':'Asia/Kolkata','coverage':'Saved uploads only; feed coverage may be incomplete.'}
    agent=YoutubeAgent(youtube_service=service,
        planner=lambda *_: {'source':'public'})
    response=agent.answer_with_context(question,{})
    assert response.status=='answered'
    assert 'Saved upload title' in response.summary
    assert 'https://www.youtube.com/watch?v=abcdefghijk' in response.summary
    assert calls==[{'limit':20,'creator':'ohnepixel','day_label':'Yesterday'}]


@pytest.mark.parametrize('failing',[False,True])
def test_a_creator_with_no_saved_uploads_is_looked_up_on_youtube(failing):
    def search(query,_limit):
        if failing:
            raise RuntimeError('offline')
        return [{'title':'New one','url':'https://www.youtube.com/watch?v=video000001','channel':'KSI'}]
    service=YoutubeCapabilityService(search_backend=search)
    service.subscription_feed=lambda payload: {'configured':True,'uploads':[],'coverage':'Saved uploads only.'}
    response=YoutubeAgent(youtube_service=service,planner=lambda *_: pytest.fail('planner')).answer('what did KSI upload')
    assert ('no saved uploads' in response.summary) if failing else ('New one' in response.summary)


@pytest.mark.parametrize('question',[
    'what did ohnepixel upload yesterday',
])
def test_missing_saved_uploads_report_coverage_without_search_or_planner(tmp_path, question):
    service=YoutubeCapabilityService(search_backend=lambda *_: pytest.fail('Missing saved uploads reached public search'))
    service.subscription_feed=lambda payload: {
        'configured':True,'uploads':[],
        'coverage':'Saved uploads only; feed coverage may be incomplete.'}
    agent=YoutubeAgent(youtube_service=service,
        planner=lambda *_: pytest.fail('Clear saved upload question reached the model planner'))
    response=agent.answer(question)
    assert response.status=='needs_fetch'
    assert 'no saved uploads' in response.summary
    assert 'feed coverage may be incomplete' in response.summary
    assert response.structured_payload['youtube_account']['items']==[]
