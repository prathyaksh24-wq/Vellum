"""Private transport to Vellum-owned Electron tabs; never discover a daily browser."""
from __future__ import annotations

import asyncio
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

import httpx

from agent.config import _resolve_against_repo


class ElectronBridge:
    def __init__(self, endpoint: str, token: str):
        self.endpoint, self.token = endpoint, token

    @classmethod
    def discover(cls, descriptor_path=None):
        try:
            path = descriptor_path or _resolve_against_repo(Path('.desktop-runtime/browser-bridge.json'))
            data = json.loads(path.read_text(encoding='utf-8'))
            url = urlsplit(data['endpoint'])
            if (data.get('version') != 1 or url.scheme != 'http' or url.hostname != '127.0.0.1'
                    or not url.port or url.path not in {'', '/'} or url.username or url.password
                    or url.query or url.fragment or not re.fullmatch(r'[a-f0-9]{64}', data['token'])):
                return None
            return cls(data['endpoint'].rstrip('/'), data['token'])
        except (OSError, ValueError, KeyError, TypeError):
            return None

    async def call(self, operation: str, **arguments):
        # The endpoint is plain loopback HTTP. Skipping certificate setup saves about
        # 100 ms on each call, and every browser refresh makes several.
        async with httpx.AsyncClient(trust_env=False, timeout=8, verify=False) as client:
            try:
                response = await client.post(self.endpoint + '/browser', json={'operation':operation, **arguments},
                    headers={'Authorization':'Bearer ' + self.token})
                response.raise_for_status()
                result = response.json()
            except (httpx.HTTPError, ValueError):
                raise ValueError('The embedded browser disconnected. Reopen Vellum desktop.') from None
        if result.get('error'):
            raise ValueError(result['error'])
        return result


class DesktopTab:
    """A tab the person is browsing, with no automation attached to it.

    It answers what the session owner asks of any page (address, title, navigation,
    closing) through the desktop app. Reading or acting on page content needs
    ElectronContext.attach() first.
    """
    viewport_size = None

    def __init__(self, context, target_id):
        self.context, self.target_id = context, target_id
        self.seen_url = 'about:blank'

    @property
    def _state(self):
        return self.context.tab_states.get(self.target_id, {})

    @property
    def url(self):
        return self._state.get('page_url') or self._state.get('url') or 'about:blank'

    def is_closed(self):
        return self.context.targets.get(self.target_id) is not self

    async def title(self):
        return str(self._state.get('title') or '')

    async def _do(self, action, **arguments):
        await self.context.bridge.call('page', target_id=self.target_id, action=action, **arguments)

    async def goto(self, url, **_):
        await self._do('navigate', url=url)

    async def go_back(self, **_):
        await self._do('back')

    async def go_forward(self, **_):
        await self._do('forward')

    async def reload(self, *, ignore_cache=False, **_):
        await self._do('reload', ignore_cache=ignore_cache)

    async def close(self):
        await self._do('close')
        self.context.forget(self.target_id)


class ElectronContext:
    """Present only registered guest pages through the existing browser owner interface."""
    def __init__(self, owner, bridge, browser):
        self.owner, self.bridge, self.browser = owner, bridge, browser
        self.targets = {}
        self.tab_states = {}
        self.profile_id = owner._browser_preferences().active_profile_id

    @property
    def pages(self):
        return [page for page in self.targets.values() if not page.is_closed()]

    def forget(self, target_id):
        page = self.targets.pop(target_id, None)
        self.tab_states.pop(target_id, None)
        if page is not None:
            self.owner._page_closed(page)

    def _swap(self, target_id, page):
        before = self.targets.get(target_id)
        self.targets[target_id] = page
        for key, value in self.owner._pages.items():
            if value is before:
                self.owner._pages[key] = page
        if self.owner.active_page is before:
            self.owner.active_page = page

    async def attach(self, browser):
        """Connect automation to the tabs so the agent can read and use them."""
        self.browser = browser
        for target_id, tab in list(self.targets.items()):
            if not isinstance(tab, DesktopTab):
                continue
            del self.targets[target_id]
            try:
                page = await self.page_for_target(target_id)
            except ValueError:
                self.targets[target_id] = tab
                if tab is self.owner.active_page:
                    raise
                continue
            self.targets[target_id] = tab
            self._swap(target_id, page)
            self.owner._watch_page(page)

    def detach(self):
        """Leave the tabs to the person, as in any browser."""
        self.browser = None
        for target_id, page in list(self.targets.items()):
            if isinstance(page, DesktopTab):
                continue
            tab = DesktopTab(self, target_id)
            self.tab_states.setdefault(target_id, {})['page_url'] = tab.seen_url = page.url
            self._swap(target_id, tab)

    async def page_for_target(self, target_id):
        if target_id in self.targets and not self.targets[target_id].is_closed():
            return self.targets[target_id]
        if self.browser is None:
            page = self.targets[target_id] = DesktopTab(self, target_id)
            return page
        for _ in range(40):
            for context in self.browser.contexts:
                for page in context.pages:
                    if page.is_closed() or page in self.targets.values():
                        continue
                    session = None
                    try:
                        session = await context.new_cdp_session(page)
                        info = await session.send('Target.getTargetInfo')
                        if info['targetInfo']['targetId'] == target_id:
                            if self.owner._profile().site_defaults.third_party_cookies == 'block':
                                await session.send('Network.setCookieControls', {
                                    'enableThirdPartyCookieRestriction': True,
                                    'disableThirdPartyCookieMetadata': True,
                                    'disableThirdPartyCookieHeuristics': True,
                                })
                            self.targets[target_id] = page
                            return page
                    except Exception:
                        continue
                    finally:
                        if session is not None:
                            await session.detach()
            await asyncio.sleep(.025)
        raise ValueError('The embedded tab did not become ready.')

    async def new_page(self):
        result = await self.bridge.call('create', background=self.owner._opening_background)
        page = await self.page_for_target(result['target_id'])
        self.owner._add_page(page)
        return page

    async def synchronize(self):
        result = await self.bridge.call('status')
        self.owner._zoom_factor = max(0.25, min(3, float(result.get('zoom_factor') or 1)))
        self.tab_states = {item['target_id']:item for item in result['tabs']}
        for item in result['tabs']:
            if item.get('background'):
                continue
            known = item['target_id'] in self.targets
            try:
                page = await self.page_for_target(item['target_id'])
            except ValueError:
                continue  # One tab that is still starting must not fail the whole session.
            selected = self.owner.active_page
            self.owner._add_page(page)
            if isinstance(page, DesktopTab) and page.url != page.seen_url and not item.get('loading'):
                page.seen_url = page.url
                self.owner._tab_titles.pop(id(page), None)
                self.owner._remember_address(page.url, str(item.get('title') or ''), visited=True)
                if page is self.owner.active_page:
                    self.owner._invalidate()
            # The person opening a tab does not move the agent off its own.
            if not known and self.owner.control == 'agent' and selected is not None and item['target_id'] == result.get('selected_target_id'):
                self.owner.active_page = selected
            # Ctrl-click and middle-click open a tab without leaving the current one.
            if item.get('behind') and not known and selected is not None:
                self.owner.active_page = selected
        for target_id in [key for key, page in self.targets.items() if isinstance(page, DesktopTab) and key not in self.tab_states]:
            self.forget(target_id)
        # Tabs the person chose or closed in the desktop window, without passing through here.
        selected = self.targets.get(result.get('selected_target_id') or '')
        if selected is not None and not selected.is_closed():
            if self.owner.control == 'agent' and self.owner.active_page is not None:
                self.owner._view_id = result['selected_target_id']
            elif selected is not self.owner.active_page:
                self.owner.active_page = selected
                self.owner._invalidate()
        for url in result.get('closed_urls', []):
            self.owner._remember_closed_url(url)
        viewport = result.get('viewport')
        if viewport and viewport != self.owner._viewport:
            self.owner._viewport = viewport
            self.owner._invalidate()
        idle = self.owner.agent_idle_seconds()
        if self.owner.control == 'agent' and (idle > 600 or idle > 60 and result.get('human_input')):
            await self.owner.release_agent()
        # Downloads use Electron's session event rather than a second CDP owner.
        for item in result.get('downloads', []):
            record = self.owner._downloads.get(item['id'])
            if record is not None:
                record.received_bytes = max(0, int(item.get('received_bytes') or 0))
                record.total_bytes = max(0, int(item.get('total_bytes') or 0))
                record.paused = bool(item.get('paused'))
            if item['id'] not in self.owner._native_download_ids:
                self.owner._native_download_ids.add(item['id'])
                page = self.targets.get(item['target_id'])
                if page is not None:
                    self.owner._download(ElectronDownload(self.bridge, item, page))

    def target_for_page(self, page):
        return next((target for target, value in self.targets.items() if value is page), '')

    async def new_cdp_session(self, page):
        if page not in self.pages:
            raise ValueError('This page does not belong to Vellum browser.')
        return await page.context.new_cdp_session(page)

    async def close(self):
        await self.bridge.call('close')
        self.targets.clear()


class ElectronDownload:
    def __init__(self, bridge, item, page):
        self.bridge, self.identity, self.page = bridge, item['id'], page
        self.suggested_filename = item['name']

    async def cancel(self):
        await self.bridge.call('download_cancel', download_id=self.identity)

    async def save_as(self, destination):
        await self.bridge.call('download_resume', download_id=self.identity)
        for _ in range(3600):
            result = await self.bridge.call('download_status', download_id=self.identity)
            if result['state'] == 'completed':
                import shutil
                await asyncio.to_thread(shutil.copyfile, result['path'], destination)
                return
            if result['state'] in {'cancelled', 'interrupted'}:
                raise ValueError('The embedded browser download failed.')
            await asyncio.sleep(.5)
        raise ValueError('The download did not finish within 30 minutes.')
