"""Behavioral coverage for local music ownership, acquisition and playback."""
from io import BytesIO
import json
from pathlib import Path
from threading import Event, Thread
import time
import wave

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest
from pydantic import ValidationError

from agent.app_actions.models import AppActionContext,AppActionRequest
from agent.app_actions.runtime import AppActionRuntime
from agent.contracts.local_music import MusicImportRequest,MusicSourceEntry,LocalPlaybackRequest,LocalPlayerReport,MusicDownloadRequest
from agent.music_library import MusicLibrary,MusicLibraryError,MusicSources,source_link,youtube_audio_url
from agent.plugins import local_music_api as routes
from agent.plugins.local_music_controls import local_music_contribution
from agent.plugins.registry import PluginRegistry


@pytest.mark.parametrize('tag', [
    '<script id="serialized-server-data">',
    "<SCRIPT ID = 'serialized-server-data'>",
    "<ScRiPt nonce='fixture' id='serialized-server-data' type='application/json'>",
])
def test_apple_metadata_uses_html_script_parsing(monkeypatch, tag):
    import httpx
    payload = [{'contentDescriptor': {'kind': 'song', 'identifiers': {'storeAdamID': '123'}},
                'title': 'A song', 'artistName': 'An artist'}]
    page = '<script id="other">not JSON</script>' + tag + json.dumps(payload) + '</SCRIPT>'
    client_type = httpx.Client
    monkeypatch.setattr('agent.music_library.httpx.Client', lambda **kwargs: client_type(
        **kwargs, transport=httpx.MockTransport(lambda request: httpx.Response(200, text=page))))
    _, entries, completeness, _ = MusicSources().apple('https://music.apple.com/us/song/example/123')
    assert len(entries) == 1 and entries[0].title == 'A song'
    assert entries[0].source_id == '123' and completeness == 'complete'


def test_apple_metadata_requires_the_exact_data_script(monkeypatch):
    import httpx
    client_type = httpx.Client
    monkeypatch.setattr('agent.music_library.httpx.Client', lambda **kwargs: client_type(
        **kwargs, transport=httpx.MockTransport(lambda request: httpx.Response(
            200, text='<SCRIPT id="unrelated">[]</SCRIPT>'))))
    with pytest.raises(MusicLibraryError, match='did not expose'):
        MusicSources().apple('https://music.apple.com/us/song/example/123')


@pytest.mark.parametrize(('text', 'action', 'query'), [
    ('please can you play A  B on my local music!', 'play', 'A  B'),
    ('Play "A  B"\tfrom\u2003my local library', 'play', '"A  B"'),
    ('pause in local player', 'pause', ''),
    ('could you go to the next track on local music', 'next', ''),
])
def test_local_command_suffix_preserves_title_spacing(text, action, query):
    from agent.plugins.local_music_controls import match_local_music_command
    request = match_local_music_command(text)
    assert request.action_id == 'local_music.playback'
    assert request.arguments == {'action': action, **({'query': query} if query else {})}


def wav_bytes():
    data=BytesIO()
    with wave.open(data,'wb') as audio:
        audio.setnchannels(1);audio.setsampwidth(2);audio.setframerate(8000);audio.writeframes(b'\0\0'*8000)
    return data.getvalue()


class Sources:
    def __init__(self): self.calls=[];self.fail=False;self.during=None
    def resolve(self,url):
        return 'Songs',[MusicSourceEntry(title='Same song',provider='youtube',source_id='abcdefghijk',source_url='https://www.youtube.com/watch?v=abcdefghijk')]*2,'unknown','Partial public snapshot'
    def download(self,url,directory,cancel):
        self.calls.append(url)
        if self.during:self.during()
        if self.fail:raise MusicLibraryError('Unavailable source')
        path=directory/'audio.wav';path.write_bytes(wav_bytes());return path


@pytest.fixture
def library(tmp_path): return MusicLibrary(tmp_path/'music',sources=Sources(),start_worker=False)


def playlist(library):
    library.import_playlist(MusicImportRequest(url='https://www.youtube.com/playlist?list=PLabcdefghijk'))
    return library.snapshot().collections[0].entries


def imported(library):
    token=library.stage_file('My song.wav',wav_bytes())
    return library.import_file(token)['entry_id']


def test_library_artwork_read_does_not_block_transport(library, monkeypatch):
    identity = imported(library)
    reading, release, played = Event(), Event(), Event()

    def slow_cover(_asset):
        reading.set()
        release.wait(3)

    def play():
        library.playback(LocalPlaybackRequest(action='play', entry_ids=[identity]))
        played.set()

    monkeypatch.setattr(library, '_embedded_cover', slow_cover)
    snapshot = Thread(target=library.snapshot)
    transport = Thread(target=play)
    snapshot.start()
    try:
        assert reading.wait(2)
        transport.start()
        assert played.wait(1), 'Playback waited for artwork extraction'
    finally:
        release.set()
        snapshot.join()
        if transport.ident is not None:
            transport.join()


def test_chat_plays_named_local_playlist_without_reading_artwork(tmp_path, library, monkeypatch):
    identity = imported(library)
    plugins = PluginRegistry(Path(__file__).parents[2]/'plugins', state_path=tmp_path/'plugins.json')
    runtime = AppActionRuntime(plugin_registry=plugins)
    runtime.register_plugin_contribution(local_music_contribution(lambda: library))
    turn = runtime.plan_submission('Play the playlist "Imported files" from my local music player')
    assert [action.action_id for action in turn.actions] == ['local_music.playback']
    monkeypatch.setattr(library, '_embedded_cover', lambda _: pytest.fail('Chat playback inspected artwork'))
    [receipt] = runtime.dispatch_many(turn.actions, AppActionContext(source='nlp'))
    assert receipt.status == 'applied', receipt.message
    assert library.player_state().queue == [identity]


def test_chat_next_on_local_player_is_transport():
    from agent.plugins.local_music_controls import match_local_music_command

    command = match_local_music_command('Play the next song on my local player')
    assert command.arguments == {'action': 'next'}


def test_chat_lists_and_plays_from_the_local_library(tmp_path, library, monkeypatch):
    identity = imported(library)
    monkeypatch.setattr('agent.plugins.local_music_controls.get_music_library', lambda: library)
    plugins = PluginRegistry(Path(__file__).parents[2]/'plugins', state_path=tmp_path/'plugins.json')
    runtime = AppActionRuntime(plugin_registry=plugins)
    runtime.register_plugin_contribution(local_music_contribution(lambda: library))

    def submit(text):
        [receipt] = runtime.dispatch_many(runtime.plan_submission(text).actions, AppActionContext(source='nlp'))
        assert receipt.status == 'applied', receipt.message
        return receipt

    submit('play something from my loacl music')
    playing = library.player_state()
    assert playing.playing and playing.queue == [identity]
    listed = submit('what other playlists do I have in my local music?')
    assert 'Imported files' in listed.message
    assert library.player_state() == playing
    submit('play my Imported files playlist')
    assert library.player_state().queue == [identity]


def test_late_end_event_cannot_advance_a_paused_queue(library):
    first = imported(library)
    library.playback(LocalPlaybackRequest(action='play', entry_ids=[first, first]))
    revision = library.player_state().revision
    library.playback(LocalPlaybackRequest(action='pause'))
    paused = library.player_state()
    library.playback(LocalPlaybackRequest(action='next', expected_revision=revision))
    assert library.player_state() == paused


def test_source_canonicalization_strips_untrusted_options():
    assert source_link('https://music.youtube.com/watch?v=abcdefghijk&feature=share')[2]=='https://www.youtube.com/watch?v=abcdefghijk'
    assert source_link('https://youtu.be/abcdefghijk')[1]=='track'
    assert source_link('https://open.spotify.com/intl-de/playlist/'+'A'*22+'?si=hello')[1]=='playlist'


@pytest.mark.parametrize('url',['file:///C:/Windows/file','https://127.0.0.1/song','https://youtube.com.evil.test/watch?v=abcdefghijk','https://user:secret@youtube.com/watch?v=abcdefghijk','https://youtube.com:9999/watch?v=abcdefghijk','--exec anything','http://youtube.com/watch?v=abcdefghijk'])
def test_untrusted_source_is_rejected(url):
    with pytest.raises(MusicLibraryError): source_link(url)


def test_subscription_links_never_become_download_urls():
    with pytest.raises(MusicLibraryError,match='subscription audio'):
        youtube_audio_url('https://open.spotify.com/track/'+'A'*22)


def test_playlist_order_duplicates_and_missing_audio_survive_restart(library):
    entries=playlist(library)
    assert len(entries)==2 and entries[0].id!=entries[1].id
    restored=MusicLibrary(library.root,sources=Sources(),start_worker=False).snapshot()
    assert [row.title for row in restored.collections[0].entries]==['Same song','Same song']
    assert restored.collections[0].completeness=='unknown'
    assert not any(row.available for row in restored.collections[0].entries)


def test_audio_is_copied_deduplicated_and_can_be_attached_to_an_occurrence(library):
    first=imported(library)
    assert imported(library)==first
    assert library.asset_path(first).read_bytes()==wav_bytes()
    entries=playlist(library)
    library.import_file(library.stage_file('owned.wav',wav_bytes()),entries[1].id)
    group=library.snapshot().collections[0]
    assert [row.available for row in group.entries]==[False,True]
    assert len(list(library.assets.iterdir()))==1


@pytest.mark.parametrize('name,content',[('track.m4p',b'fake'),('track.mp3',b'<html>Login required</html>'),('../../data.json',b'{}'),('empty.wav',b'')])
def test_invalid_or_protected_files_do_not_enter_library(library,name,content):
    with pytest.raises(MusicLibraryError):library.stage_file(name,content)
    assert not library.snapshot().collections and not list(library.staging.iterdir())


def test_download_supports_current_and_older_clients():
    MusicDownloadRequest(entry_ids=['song'])
    MusicImportRequest(url='https://www.youtube.com/watch?v=abcdefghijk',download_mp3=True)
    MusicDownloadRequest(entry_ids=['song'],permission_confirmed=True)
    with pytest.raises(ValidationError):MusicDownloadRequest(entry_ids=['song'],permission_confirmed=False)


@pytest.mark.parametrize(('provider', 'url'), [
    ('youtube', 'https://music.youtube.com/watch?v=abcdefghijk'),
    ('spotify', 'https://open.spotify.com/playlist/' + 'A'*22),
    ('apple_music', 'https://music.apple.com/us/playlist/example/pl.123'),
])
def test_link_mp3_waits_for_explicit_import_and_preserves_name(tmp_path, monkeypatch, provider, url):
    from agent.music_library import ffmpeg_path
    from mutagen.id3 import ID3

    if not ffmpeg_path():
        pytest.skip('Optional FFmpeg encoder is unavailable')
    recording = 'https://www.youtube.com/watch?v=abcdefghijk'
    entry = MusicSourceEntry(title='A song', artist='An artist', album='An album', duration_ms=1000,
                             provider=provider, source_id='abcdefghijk', source_url=url)
    sources = MusicSources()
    monkeypatch.setattr(sources, 'resolve', lambda _: ('My playlist', [entry], 'complete', ''))
    monkeypatch.setattr(sources, 'discover', lambda _: [
        entry.model_copy(update={'provider':'youtube', 'source_url':recording}),
        entry.model_copy(update={'title':'A song (Live)', 'source_url':'https://www.youtube.com/watch?v=zzzzzzzzzzz'}),
    ])
    library = MusicLibrary(tmp_path/'music', sources=sources, start_worker=False)
    monkeypatch.setattr(library, 'require_mp3_tools', lambda: None)

    def download(source, folder, cancel, *, on_output):
        assert source == recording
        on_output(b'vellum-bytes:25:100')
        job = library.snapshot().jobs[0]
        assert job.stage == 'downloading' and job.progress == 25
        path = folder/'audio.wav'
        path.write_bytes(wav_bytes())
        # Minimal PNG marker is enough for the existing embedded cover reader.
        (folder/'audio.png').write_bytes(b'\x89PNG\r\n\x1a\n' + b'fixture')
        return path

    monkeypatch.setattr(sources, 'download', download)
    receipt = library.import_playlist(MusicImportRequest(url=url, download_mp3=True, permission_confirmed=True))
    state = library.snapshot()
    draft = state.pending_imports[0]
    assert not state.collections and draft.name == 'My playlist'
    with pytest.raises(MusicLibraryError, match='downloads to finish'):
        library.finish_import(receipt['collection_id'])
    assert library.process_next()
    state = library.snapshot()
    assert state.jobs[0].status == 'complete' and state.pending_imports[0].entries[0].available
    assert library.artwork_path(draft.entries[0].id).is_file()
    with pytest.raises(MusicLibraryError):
        library.asset_path(draft.entries[0].id)
    library.import_playlist(MusicImportRequest(pending_import_id=draft.id))
    state = library.snapshot()
    assert not state.pending_imports and state.collections[0].name == 'My playlist'
    imported_entry = state.collections[0].entries[0]
    path = library.asset_path(imported_entry.id)
    assert path.suffix == '.mp3' and imported_entry.audio_source == recording
    assert imported_entry.artwork_url and str(ID3(path)['TIT2']) == 'A song'


def test_jobs_are_idempotent_while_active_and_become_audio_only_after_validation(library):
    entries=playlist(library)
    one=library.enqueue([entries[0].id])
    assert library.enqueue([entries[0].id])['job_ids']==one['job_ids']
    assert not library.snapshot().collections[0].entries[0].available
    assert library.process_next()
    state=library.snapshot()
    assert state.jobs[0].status=='complete'
    assert [entry.available for entry in state.collections[0].entries]==[True,False]
    assert state.collections[0].entries[0].audio_source.startswith('https://www.youtube.com/')


def test_invalid_batch_is_atomic(library):
    entries=playlist(library)
    library.import_playlist(MusicImportRequest(entries=[MusicSourceEntry(title='Spotify song',provider='spotify',source_url='https://open.spotify.com/track/'+'A'*22)]))
    spotify=library.snapshot().collections[0].entries[0]
    with pytest.raises(MusicLibraryError):library.enqueue([entries[0].id,spotify.id])
    assert not library.snapshot().jobs


def test_cancel_during_acquisition_does_not_register_audio(library):
    entry=playlist(library)[0]
    job=library.enqueue([entry.id])['job_ids'][0]
    library.sources.during=lambda:library.manage_job(job,'cancel')
    library.process_next()
    assert library.snapshot().jobs[0].status=='cancelled'
    assert not library.snapshot().collections[0].entries[0].available


def test_cancel_downloads_action_stops_all_jobs_and_reports_audio_folder(tmp_path,library):
    entries=playlist(library)
    job_ids=library.enqueue([entry.id for entry in entries])['job_ids']
    running=Event()
    with library.db() as db:db.execute("UPDATE jobs SET status='running' WHERE id=?",(job_ids[0],))
    library._cancels[job_ids[0]]=running
    plugins=PluginRegistry(Path(__file__).parents[2]/'plugins',state_path=tmp_path/'plugins.json')
    runtime=AppActionRuntime(plugin_registry=plugins)
    runtime.register_plugin_contribution(local_music_contribution(lambda:library))
    receipt=runtime.dispatch(AppActionRequest(action_id='local_music.cancel_downloads',arguments={}),AppActionContext(source='ui'))
    assert receipt.status=='applied',receipt.message
    assert receipt.result['cancelled']==len(job_ids)
    assert running.is_set()
    snapshot=library.snapshot()
    assert snapshot.storage_path==str(library.assets.resolve())
    assert {job.status for job in snapshot.jobs}=={'cancelled'}
    assert library.cancel_downloads()['changed'] is False


def test_failure_is_visible_and_retry_uses_same_entry(library):
    entry=playlist(library)[0];job=library.enqueue([entry.id])['job_ids'][0]
    library.sources.fail=True;library.process_next()
    assert library.snapshot().jobs[0].status=='failed'
    library.sources.fail=False;library.manage_job(job,'retry');library.process_next()
    assert library.snapshot().jobs[0].status=='complete'
    assert len(library.sources.calls)==2


def test_restart_recovers_interrupted_job_and_pauses_player(library):
    identity=imported(library);entry=playlist(library)[0];job=library.enqueue([entry.id])['job_ids'][0]
    library.playback(LocalPlaybackRequest(action='play',entry_ids=[identity]))
    with library.db() as db:db.execute("UPDATE jobs SET status='running' WHERE id=?",(job,))
    restored=MusicLibrary(library.root,sources=Sources(),start_worker=False).snapshot()
    assert restored.jobs[0].status=='failed' and 'Retry' in restored.jobs[0].error
    assert not restored.player.playing and restored.player.queue==[identity]


def test_measured_position_is_preserved_by_volume_and_stale_reports_do_not_ack_commands(library):
    identity=imported(library)
    library.playback(LocalPlaybackRequest(action='play',entry_ids=[identity]))
    owner='owner_abcdefghijklmnop'
    library.report(LocalPlayerReport(owner_id=owner,revision=1,entry_id=identity,playing=True,seconds=.4,duration=1))
    result=library.playback(LocalPlaybackRequest(action='volume',volume=.2))
    assert result['revision']==2 and library.player_state().seconds==.4
    library.report(LocalPlayerReport(owner_id=owner,revision=1,entry_id=identity,seconds=.1))
    assert library.player_state().observed['seconds']==.4


def test_second_window_cannot_steal_an_active_owner(library):
    first=LocalPlayerReport(owner_id='first_abcdefghijklmnop',revision=0)
    second=LocalPlayerReport(owner_id='second_abcdefghijklmnop',revision=0)
    assert library.report(first)['accepted']
    assert not library.report(second)['accepted']
    with library.db() as db:db.execute('UPDATE player SET expires=0')
    assert library.report(second)['accepted']


def test_missing_audio_is_not_playable_and_path_traversal_cannot_read_files(library):
    identity=imported(library);library.asset_path(identity).unlink()
    assert not library.snapshot().collections[0].entries[0].available
    with pytest.raises(MusicLibraryError):library.playback(LocalPlaybackRequest(action='play',entry_ids=[identity]))
    with pytest.raises(MusicLibraryError):library.asset_path('../../.env')


def test_export_roundtrip_preserves_unknown_completeness_and_source_ids(library):
    playlist(library);group=library.snapshot().collections[0];manifest=library.export(group.id)
    library.import_playlist(MusicImportRequest(name=manifest['name'],entries=manifest['entries'],completeness=manifest['completeness'],source_origin=manifest['source_url']))
    copied=library.snapshot().collections[0]
    assert copied.completeness=='unknown' and copied.source_url==group.source_url
    assert [entry.source_id for entry in copied.entries]==['abcdefghijk','abcdefghijk']
    assert str(library.root) not in json.dumps(manifest)


def test_action_catalog_enablement_and_typed_mutations(tmp_path,library):
    root=Path(__file__).parents[2]/'plugins'
    plugins=PluginRegistry(root,state_path=tmp_path/'plugins.json')
    runtime=AppActionRuntime(plugin_registry=plugins)
    runtime.register_plugin_contribution(local_music_contribution(lambda:library))
    request=AppActionRequest(action_id='local_music.playlist',arguments={'url':'https://www.youtube.com/playlist?list=PLabcdefghijk'})
    receipt=runtime.dispatch(request,AppActionContext(source='ui'))
    assert receipt.status=='applied',receipt
    plugins.set_enabled('local_music',False)
    assert not any(item.id.startswith('local_music.') for item in runtime.catalog().actions)
    assert runtime.dispatch(request.model_copy(update={'request_id':'new-request'}),AppActionContext(source='ui')).status=='unavailable'


def test_local_audio_http_ranges_and_cross_origin_guards(library,monkeypatch):
    monkeypatch.setattr(routes,'get_music_library',lambda:library)
    app=FastAPI();app.include_router(routes.router,prefix='/api');app.dependency_overrides[routes.enabled]=lambda:None
    identity=imported(library)
    with TestClient(app,base_url='http://127.0.0.1:8000',client=('127.0.0.1',50000)) as web:
        entry = web.get('/api/music/local/entry/'+identity)
        assert entry.status_code == 200 and entry.json()['available']
        assert web.get('/api/music/local/entry/missing').status_code == 404
        assert web.get('/api/music/local/entry/'+identity,headers={'Origin':'https://evil.example'}).status_code == 403
        response=web.get('/api/music/local/audio/'+identity,headers={'Range':'bytes=0-43'})
        assert response.status_code==206 and response.content==wav_bytes()[:44]
        assert response.headers['cache-control']=='no-store'
        body={'owner_id':'owner_abcdefghijklmnop','revision':0}
        assert web.post('/api/music/local/player/report',json=body).status_code==403
        assert web.post('/api/music/local/player/report',json=body,headers={'X-Vellum-Music':'1','Origin':'https://evil.example'}).status_code==403
        assert web.post('/api/music/local/player/report',json=body,headers={'X-Vellum-Music':'1','Origin':'http://127.0.0.1:5173'}).status_code==200


def test_tool_never_uses_ambient_config_cookies_or_shell(monkeypatch,tmp_path):
    seen={}
    class Process:
        returncode=0
        def poll(self):return 0
        def wait(self,timeout):return 0
    def popen(args,**kwargs):seen.update(args=args,kwargs=kwargs);return Process()
    monkeypatch.setattr('agent.music_library.subprocess.Popen',popen)
    MusicSources().run_tool(['--skip-download','--','https://www.youtube.com/watch?v=abcdefghijk'])
    assert '--ignore-config' in seen['args'] and '--no-plugin-dirs' in seen['args'] and '--no-exec' in seen['args']
    assert '--cookies' not in seen['args'] and '--cookies-from-browser' not in seen['args']
    assert not seen['kwargs'].get('shell')


def test_single_audio_download_does_not_use_abort_after_one_flag(tmp_path):
    class SingleSong(MusicSources):
        def run_tool(self, args, **kwargs):
            assert '--no-playlist' in args
            assert '--max-downloads' not in args
            (tmp_path/'audio.wav').write_bytes(wav_bytes())
    result = SingleSong().download('https://www.youtube.com/watch?v=abcdefghijk',tmp_path,Event())
    assert result.read_bytes() == wav_bytes()


def test_youtube_artwork_is_available_before_audio_is_downloaded(library):
    entry = playlist(library)[0]
    assert library.snapshot().collections[0].entries[0].artwork_url == 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg'


def test_link_conversion_automatically_imports_after_every_song_is_ready(tmp_path,monkeypatch):
    from agent.music_library import ffmpeg_path
    if not ffmpeg_path():pytest.skip('Optional encoder unavailable')
    sources=MusicSources()
    entry=MusicSourceEntry(title='Song',provider='youtube',source_id='abcdefghijk',source_url='https://www.youtube.com/watch?v=abcdefghijk')
    monkeypatch.setattr(sources,'resolve',lambda url:('Playlist',[entry,entry],'complete',''))
    def download(url,directory,cancel,**kwargs):
        path=directory/'audio.wav'
        path.write_bytes(wav_bytes())
        return path
    monkeypatch.setattr(sources,'download',download)
    library=MusicLibrary(tmp_path/'music',sources=sources,start_worker=False)
    library.import_playlist(MusicImportRequest(url=entry.source_url,download_mp3=True,auto_import=True))
    assert library.process_next()
    assert len(library.snapshot().pending_imports)==1
    assert library.process_next()
    state=library.snapshot()
    assert not state.pending_imports and len(state.collections)==1
    assert all(entry.available for entry in state.collections[0].entries)


@pytest.mark.parametrize(('suffix','codec'),[('.aiff','pcm_s16be'),('.wma','wmav2'),('.m4a','alac')])
def test_extra_import_formats_are_normalized_for_browser_playback(tmp_path,library,suffix,codec):
    import subprocess
    from agent.music_library import ffmpeg_path
    encoder=ffmpeg_path()
    if not encoder:pytest.skip('Optional encoder unavailable')
    wav=tmp_path/'input.wav'
    wav.write_bytes(wav_bytes())
    source=tmp_path/('Clip'+suffix)
    subprocess.run([encoder,'-nostdin','-hide_banner','-loglevel','error','-i',str(wav),'-c:a',codec,str(source)],check=True)
    identity=library.import_file(library.stage_file(source.name,source.read_bytes()))['entry_id']
    assert library.asset_path(identity).suffix=='.flac'
    assert library.snapshot().collections[0].entries[0].available
    assert source.is_file()


@pytest.mark.parametrize(('url','provider','kind'),[
    ('https://music.amazon.in/albums/B012345678','amazon_music','album'),
    ('https://music.amazon.com/albums/B012345678?trackAsin=B987654321','amazon_music','track'),
    ('https://www.jiosaavn.com/song/leja-re/OQsEfQFVUXk','jiosaavn','track'),
    ('https://soundcloud.com/artist/sets/playlist','soundcloud','playlist'),
    ('https://artist.bandcamp.com/album/record','bandcamp','album'),
])
def test_named_music_provider_links_are_recognized(url,provider,kind):
    assert source_link(url)[:2]==(provider,kind)


def test_download_workers_run_three_songs_concurrently_without_duplicate_jobs(tmp_path):
    from threading import Lock
    sources=Sources()
    release,three_started=Event(),Event()
    lock=Lock()
    active,maximum,calls=0,0,0
    def download(url,directory,cancel):
        nonlocal active,maximum,calls
        with lock:
            active+=1
            calls+=1
            maximum=max(maximum,active)
            if active==3:three_started.set()
        release.wait(5)
        with lock:active-=1
        path=directory/'audio.wav'
        path.write_bytes(wav_bytes())
        return path
    sources.download=download
    library=MusicLibrary(tmp_path/'music',sources=sources,start_worker=False)
    try:
        library.import_playlist(MusicImportRequest(entries=[
            MusicSourceEntry(title=f'Song {index}',provider='youtube',source_id='abcdefghijk',source_url='https://www.youtube.com/watch?v=abcdefghijk') for index in range(5)]))
        entries=library.snapshot().collections[0].entries
        library.enqueue([entry.id for entry in entries])
        library._start_worker=True
        library._ensure_worker()
        assert three_started.wait(3)
        release.set()
        deadline=time.monotonic()+5
        while time.monotonic()<deadline:
            if all(job.status=='complete' for job in library.snapshot().jobs):break
            time.sleep(.02)
        assert len(library.snapshot().jobs)==5
        assert all(job.status=='complete' for job in library.snapshot().jobs)
        assert calls==5 and maximum==3
    finally:
        release.set()
        library.close()
    assert all(not thread.is_alive() for thread in library._threads)


def test_refresh_adds_new_occurrences_and_preserves_downloaded_audio(library):
    first,second=playlist(library)
    library.import_file(library.stage_file('song.wav',wav_bytes()),first.id)
    group=library.snapshot().collections[0]
    file=library.asset_path(first.id)
    original=library.sources.resolve(group.source_url)
    library.sources.resolve=lambda url:(original[0],original[1]+[original[1][0]],'complete','Refreshed source')
    assert library.refresh_playlist(group.id)['added']==1
    updated=library.snapshot().collections[0]
    assert len(updated.entries)==3
    assert [entry.id for entry in updated.entries[:2]]==[first.id,second.id]
    assert library.asset_path(first.id)==file and file.is_file()
    assert library.refresh_playlist(group.id)['added']==0


def test_incomplete_youtube_mix_explains_the_exposed_count(monkeypatch):
    from unittest.mock import Mock
    from agent.plugins import youtube_runtime
    client=Mock()
    client._api_get.side_effect=[
        {'items':[]},
        {'items':[{'snippet':{'title':'Song','resourceId':{'videoId':'abcdefghijk'}}}],'pageInfo':{'totalResults':0}},
    ]
    monkeypatch.setattr('agent.plugins.registry.get_plugin_registry',lambda:Mock(is_enabled=lambda name:True))
    monkeypatch.setattr(youtube_runtime,'youtube_status',lambda:{'connected':True})
    monkeypatch.setattr(youtube_runtime,'youtube_client',lambda:client)
    result=MusicSources().youtube_playlist('https://www.youtube.com/playlist?list=RDTMAKabcdefghijk')
    assert len(result[1])==1 and result[2]=='partial'
    assert '1 songs' in result[3] and 'Personalized mixes' in result[3]


@pytest.fixture
def public_music_client(monkeypatch):
    import sys
    from importlib.machinery import ModuleSpec
    from types import ModuleType
    from unittest.mock import Mock

    client = Mock()
    module = ModuleType("ytmusicapi")
    module.__spec__ = ModuleSpec("ytmusicapi", loader=None)
    module.YTMusic = Mock(return_value=client)
    monkeypatch.setitem(sys.modules, "ytmusicapi", module)
    return client


def test_music_import_reads_all_65_tracks_from_the_public_music_api(public_music_client):
    client=public_music_client
    client.get_playlist.return_value={'title':'Archive Mix','trackCount':65,'tracks':[
        {'videoId':f'{index:011d}','title':f'Song {index}','artists':[{'name':'Artist'}]} for index in range(65)]}
    sources=MusicSources()
    title,entries,completeness,note=sources.resolve('https://music.youtube.com/playlist?list=RDTMAKabcdefghijk')
    assert title=='Archive Mix' and len(entries)==65 and completeness=='complete'
    client.get_playlist.assert_called_once_with('RDTMAKabcdefghijk',limit=5000)


def test_music_mix_cannot_silently_import_a_partial_data_api_snapshot(monkeypatch):
    sources=MusicSources()
    monkeypatch.setattr(sources,'music_playlist',lambda url:None)
    monkeypatch.setattr(sources,'youtube_playlist',lambda url:('Archive Mix',[], 'partial','26 songs'))
    monkeypatch.setattr(sources,'run_tool',lambda *args,**kwargs:(_ for _ in ()).throw(MusicLibraryError('Source unavailable')))
    assert sources.resolve('https://music.youtube.com/playlist?list=RDTMAKabcdefghijk')[2]=='partial'


def test_music_reader_rejects_a_truncated_response_instead_of_claiming_completion(public_music_client):
    sources=MusicSources()
    client=public_music_client
    client.get_playlist.return_value={'title':'Mix','trackCount':65,'tracks':[{'videoId':'abcdefghijk','title':'One song'}]}
    assert sources.music_playlist('https://music.youtube.com/playlist?list=RDTMAKabcdefghijk') is None


def test_removal_keeps_shared_audio_and_preserves_the_current_queue_item(library):
    first,second = playlist(library)
    for entry in (first,second):
        library.import_file(library.stage_file('song.wav',wav_bytes()),entry.id)
    library.playback(LocalPlaybackRequest(action='play',entry_ids=[first.id,second.id],position=1))
    library.playback(LocalPlaybackRequest(action='seek',seconds=0.5))
    shared = library.asset_path(first.id)
    library.remove(entry_id=first.id)
    state = library.snapshot().player
    assert state.queue == [second.id] and state.index == 0 and state.seconds == 0.5
    assert shared.is_file()
    assert library.asset_path(second.id) == shared
    library.remove(collection_id=library.snapshot().collections[0].id)
    assert not library.snapshot().collections
    assert not shared.exists()
    assert not library.snapshot().player.queue
    assert not library.snapshot().player.playing


def test_removing_an_active_download_prevents_audio_from_being_committed(library):
    entries = playlist(library)
    library.enqueue([entries[0].id])
    library.sources.during = lambda: library.remove(entry_id=entries[0].id)
    assert library.process_next()
    assert not library.snapshot().jobs
    assert len(library.snapshot().collections[0].entries) == 1
    assert not list(library.assets.iterdir())
    assert not list(library.staging.iterdir())


def test_remove_is_typed_idempotent_and_uses_the_existing_action_owner(tmp_path,library):
    plugins=PluginRegistry(Path(__file__).parents[2]/'plugins',state_path=tmp_path/'plugins.json')
    runtime=AppActionRuntime(plugin_registry=plugins)
    runtime.register_plugin_contribution(local_music_contribution(lambda:library))
    identity=imported(library)
    request=AppActionRequest(action_id='local_music.remove',arguments={'entry_id':identity})
    assert runtime.dispatch(request,AppActionContext(source='ui')).status == 'applied'
    assert not library.snapshot().collections[0].entries
    assert library.remove(entry_id=identity)['changed'] is False
    with pytest.raises(MusicLibraryError):
        library.remove()


@pytest.mark.parametrize('failure',['access','unavailable','auth'])
def test_spotify_import_uses_same_public_fallback_without_hiding_auth_failure(monkeypatch,failure):
    from unittest.mock import Mock
    from plugins.connectors.spotify.errors import SpotifyAccessDenied,SpotifyResourceUnavailable,SpotifyAuthError
    from agent.plugins import spotify_runtime
    public_playlist = spotify_runtime.spotify_public_playlist
    client=Mock();client.request.side_effect=[{'name':'My playlist'}, {'access':SpotifyAccessDenied,'unavailable':SpotifyResourceUnavailable,'auth':SpotifyAuthError}[failure]('Denied')]
    monkeypatch.setattr('agent.plugins.registry.get_plugin_registry',lambda:Mock(is_enabled=lambda name:True))
    monkeypatch.setattr(spotify_runtime,'spotify_client',lambda:client)
    monkeypatch.setattr(spotify_runtime,'spotify_catalog_query_gate',lambda url:(url,None))
    read=Mock(return_value=[{'name':'Public song','artists':['Artist'],'id':'B'*22,'external_url':'https://open.spotify.com/track/'+'B'*22}])
    monkeypatch.setattr(public_playlist,'read_public_playlist',read)
    if failure=='auth':
        with pytest.raises(SpotifyAuthError):MusicSources().spotify('playlist','https://open.spotify.com/playlist/'+'A'*22)
        read.assert_not_called()
    else:
        title,entries,completeness,note=MusicSources().spotify('playlist','https://open.spotify.com/playlist/'+'A'*22)
        assert title=='My playlist' and entries[0].title=='Public song' and completeness=='unknown'
        read.assert_called_once_with('A'*22)


def test_localhost_file_upload_is_readable_in_library_and_audio(tmp_path,library,monkeypatch):
    from agent.app_actions import runtime as runtime_module
    plugins=PluginRegistry(Path(__file__).parents[2]/'plugins',state_path=tmp_path/'plugins.json')
    runtime=AppActionRuntime(plugin_registry=plugins)
    runtime.register_plugin_contribution(local_music_contribution(lambda:library))
    monkeypatch.setattr(runtime_module,'get_app_action_runtime',lambda:runtime)
    monkeypatch.setattr(routes,'get_music_library',lambda:library)
    app=FastAPI();app.include_router(routes.router,prefix='/api');app.dependency_overrides[routes.enabled]=lambda:None
    with TestClient(app,base_url='http://127.0.0.1:8000',client=('127.0.0.1',50000)) as web:
        headers={'Origin':'http://localhost:5173','Sec-Fetch-Site':'cross-site','X-Vellum-Music':'1'}
        response=web.post('/api/music/local/files',headers=headers,files={'file':('Owned song.wav',wav_bytes(),'audio/wav')},data={'entry_id':''})
        assert response.status_code==200,response.text
        receipt=response.json();assert receipt['status']=='applied',receipt
        snapshot=web.get('/api/music/local/library',headers=headers).json()
        entry=snapshot['collections'][0]['entries'][0];assert entry['available'] and entry['title']=='Owned song'
        audio=web.get('/api/music/local/audio/'+entry['id'],headers={'Sec-Fetch-Site':'same-site'})
        assert audio.status_code==200 and audio.content==wav_bytes()


def test_embedded_local_cover_is_projected_and_served_without_changing_audio(library,tmp_path,monkeypatch):
    import base64
    from mutagen.wave import WAVE
    from mutagen.id3 import APIC
    image=base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJX8AAAAASUVORK5CYII=')
    source=tmp_path/'covered.wav';source.write_bytes(wav_bytes())
    audio=WAVE(source);audio.add_tags();audio.tags.add(APIC(mime='image/png',type=3,data=image));audio.save()
    original=source.read_bytes();entry=library.import_file(library.stage_file('covered.wav',original))['entry_id']
    card=library.snapshot().collections[0].entries[0]
    assert card.model_dump().get('artwork_url')=='/api/music/local/artwork/'+entry
    monkeypatch.setattr(routes,'get_music_library',lambda:library)
    app=FastAPI();app.include_router(routes.router,prefix='/api');app.dependency_overrides[routes.enabled]=lambda:None
    with TestClient(app,base_url='http://127.0.0.1:8000',client=('127.0.0.1',50000)) as web:
        response=web.get(card.artwork_url);assert response.status_code==200 and response.content==image
        assert response.headers['content-type'].startswith('image/png')
    assert library.asset_path(entry).read_bytes()==original


def test_missing_embedded_cover_stays_empty_and_artwork_route_is_guarded(library,monkeypatch):
    identity=imported(library);assert library.snapshot().collections[0].entries[0].artwork_url==''
    monkeypatch.setattr(routes,'get_music_library',lambda:library)
    app=FastAPI();app.include_router(routes.router,prefix='/api');app.dependency_overrides[routes.enabled]=lambda:None
    with TestClient(app,base_url='http://127.0.0.1:8000',client=('127.0.0.1',50000)) as web:
        assert web.get('/api/music/local/artwork/'+identity).status_code==404
        assert web.get('/api/music/local/artwork/'+identity,headers={'Origin':'https://evil.example'}).status_code==403


@pytest.mark.parametrize('image',[b'<svg xmlns="http://www.w3.org/2000/svg"><script>bad()</script></svg>',b'\xff\xd8\xff'+b'x'*(4*1024*1024)],ids=['unsupported-svg','oversized-jpeg'])
def test_unsupported_or_oversized_embedded_cover_does_not_break_audio(library,tmp_path,image):
    from mutagen.wave import WAVE
    from mutagen.id3 import APIC
    source=tmp_path/'covered.wav';source.write_bytes(wav_bytes());audio=WAVE(source);audio.add_tags();audio.tags.add(APIC(mime='image/jpeg',type=3,data=image));audio.save()
    identity=library.import_file(library.stage_file('covered.wav',source.read_bytes()))['entry_id']
    card=library.snapshot().collections[0].entries[0]
    assert card.available and card.artwork_url=='' and library.asset_path(identity).is_file()
