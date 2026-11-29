#!/usr/bin/env python3
"""botctl: the bot's hands on its own computer.

Drives the visible Chromium through the DevTools protocol, so a bot can browse while
the user watches the same screen. Every command prints one JSON object.
"""

import json
import os
import subprocess
import sys
import time
import urllib.request

import websocket

PORT = 9222
PROFILE = os.path.expanduser("~/.config/vellum-chromium")
TEXT_LIMIT = 12000


def out(ok, **data):
    print(json.dumps({"ok": ok, **data}, ensure_ascii=False))
    sys.exit(0 if ok else 1)


def targets():
    with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json", timeout=2) as response:
        return [t for t in json.load(response) if t.get("type") == "page"]


def ensure_browser():
    try:
        if targets():
            return
    except OSError:
        pass
    subprocess.Popen(
        ["chromium", "--no-sandbox", "--disable-dev-shm-usage", "--no-first-run", "--no-default-browser-check",
         f"--remote-debugging-port={PORT}", "--remote-allow-origins=*", f"--user-data-dir={PROFILE}",
         "--test-type", "--start-maximized", "--window-position=0,0", "--window-size=1280,800", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    for _ in range(60):
        time.sleep(0.25)
        try:
            if targets():
                return
        except OSError:
            continue
    out(False, error="The browser did not start.")


class Page:
    def __init__(self):
        ensure_browser()
        self.ws = websocket.create_connection(targets()[0]["webSocketDebuggerUrl"], timeout=30)
        self.n = 0

    def call(self, method, **params):
        self.n += 1
        self.ws.send(json.dumps({"id": self.n, "method": method, "params": params}))
        while True:
            message = json.loads(self.ws.recv())
            if message.get("id") == self.n:
                if "error" in message:
                    raise RuntimeError(message["error"].get("message", "DevTools error"))
                return message.get("result", {})

    def js(self, expression):
        result = self.call("Runtime.evaluate", expression=expression, returnByValue=True, awaitPromise=True)
        if result.get("exceptionDetails"):
            raise RuntimeError(result["exceptionDetails"].get("text", "Script error"))
        return result.get("result", {}).get("value")

    def wait_loaded(self, seconds=20):
        end = time.time() + seconds
        while time.time() < end:
            try:
                if self.js("document.readyState") == "complete":
                    return
            except RuntimeError:
                pass
            time.sleep(0.3)

    def where(self):
        return {"url": self.js("location.href"), "title": self.js("document.title")}


FIND = """(q) => {
  const visible = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  try { const s = document.querySelector(q); if (s) return s; } catch (_) {}
  const want = q.trim().toLowerCase();
  const pool = [...document.querySelectorAll('a,button,input,textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],label,summary')].filter(visible);
  const text = e => (e.innerText || e.value || e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.title || '').trim().toLowerCase();
  return pool.find(e => text(e) === want) || pool.find(e => text(e).includes(want)) || null;
}"""


def main(argv):
    if not argv:
        out(False, error="Usage: botctl open|text|links|click|type|key|back|ensure-browser ...")
    command, args = argv[0], argv[1:]
    if command == "ensure-browser":
        ensure_browser()
        out(True)
    if command == "key":
        subprocess.run(["xdotool", "key", "--clearmodifiers", *args], check=False)
        out(True, keys=args)
    page = Page()
    if command == "open":
        url = args[0] if args else ""
        if "://" not in url:
            url = "https://" + url
        page.call("Page.navigate", url=url)
        page.wait_loaded()
        out(True, **page.where())
    if command == "back":
        page.js("history.back()")
        time.sleep(1)
        page.wait_loaded()
        out(True, **page.where())
    if command == "text":
        text = page.js("document.body ? document.body.innerText : ''") or ""
        out(True, **page.where(), text=text[:TEXT_LIMIT], truncated=len(text) > TEXT_LIMIT)
    if command == "links":
        links = page.js("""[...document.querySelectorAll('a[href]')].filter(a => a.offsetParent && a.innerText.trim())
            .slice(0, 80).map(a => ({text: a.innerText.trim().slice(0, 100), href: a.href}))""")
        out(True, **page.where(), links=links)
    if command == "click":
        query = " ".join(args)
        done = page.js(f"""(() => {{ const e = ({FIND})({json.dumps(query)}); if (!e) return false;
            e.scrollIntoView({{block: 'center'}}); e.click(); return (e.innerText || e.value || e.tagName).trim().slice(0, 80); }})()""")
        if not done:
            out(False, error=f"Nothing on the page matches {query!r}. Read the page with text or links first.", **page.where())
        time.sleep(1)
        page.wait_loaded()
        out(True, clicked=done, **page.where())
    if command == "type":
        if len(args) < 2:
            out(False, error="Usage: botctl type <field> <text> [--submit]")
        submit = "--submit" in args
        field, text = args[0], " ".join(a for a in args[1:] if a != "--submit")
        done = page.js(f"""(() => {{ const e = ({FIND})({json.dumps(field)}); if (!e) return false;
            e.scrollIntoView({{block: 'center'}}); e.focus();
            const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value');
            if (setter && 'value' in e) setter.set.call(e, {json.dumps(text)}); else e.textContent = {json.dumps(text)};
            e.dispatchEvent(new Event('input', {{bubbles: true}})); e.dispatchEvent(new Event('change', {{bubbles: true}}));
            if ({json.dumps(submit)}) {{ if (e.form && e.form.requestSubmit) e.form.requestSubmit(); else
              e.dispatchEvent(new KeyboardEvent('keydown', {{key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true}})); }}
            return true; }})()""")
        if not done:
            out(False, error=f"No field matches {field!r}.", **page.where())
        if submit:
            time.sleep(1)
            page.wait_loaded()
        out(True, typed=len(text), submitted=submit, **page.where())
    out(False, error=f"Unknown command {command!r}.")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except SystemExit:
        raise
    except Exception as exc:  # report every failure as JSON for the bot
        out(False, error=str(exc))
