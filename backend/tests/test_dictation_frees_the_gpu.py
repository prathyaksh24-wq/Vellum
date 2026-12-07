import asyncio

from agent.voice import session as voice


def test_dictation_model_unloads_after_use_and_stays_while_busy(monkeypatch):
    monkeypatch.setattr(voice, "DICTATION_IDLE_SECONDS", 0.05)
    monkeypatch.setattr(voice, "DICTATION_DONE_SECONDS", 0.05)
    stopped = []

    class Session(voice.WhisperDictationSession):
        async def _transcribe(self, audio, **kwargs):
            async with self._lock:
                await asyncio.sleep(0.15)
            return "text"

        async def _stop_worker(self):
            stopped.append(self._lock.locked())

    async def scenario():
        session = Session()
        assert await session.transcribe(b"", duration_seconds=1) == "text" and not stopped
        second = asyncio.create_task(session.transcribe(b"", duration_seconds=1))
        await asyncio.sleep(0.1)
        assert not stopped  # its timer fired mid-recording and waited
        await second
        await asyncio.sleep(0.12)
        assert stopped and all(stopped)

    asyncio.run(scenario())
