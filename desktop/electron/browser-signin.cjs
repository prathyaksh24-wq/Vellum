// Google refuses to sign in inside an app's own browser. The person signs in with
// a browser they already have, on a profile that belongs to Vellum (never their
// everyday one). When they finish, that browser hands over its Google cookies.
const path = require('node:path');
const fs = require('node:fs');
const {spawn: spawnProcess} = require('node:child_process');

const GOOGLE = /(^|\.)(google\.com|google\.[a-z]{2,3}|google\.com?\.[a-z]{2}|youtube\.com)$/;
const googleCookie = cookie => GOOGLE.test(String(cookie?.domain || '').replace(/^\./, '').toLowerCase());
const signedIn = cookies => cookies.some(cookie => /^\.?google\.com$/.test(cookie.domain) && ['SID', '__Secure-1PSID'].includes(cookie.name) && cookie.value);

function signInBlocked(url) {
  try { const {hostname, pathname} = new URL(url); return hostname === 'accounts.google.com' && /\/signin\/rejected/.test(pathname); } catch { return false; }
}

// Where the person was going when Google turned them away.
function signInReturn(url) {
  try {
    const next = new URL(new URL(url).searchParams.get('continue'));
    if (next.protocol === 'https:' && GOOGLE.test(next.hostname) && !next.username) return next.href;
  } catch {}
  return 'https://www.google.com/';
}

function findSignInBrowser({env = process.env, exists = fs.existsSync} = {}) {
  const roots = [env.PROGRAMFILES || 'C:/Program Files', env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)', env.LOCALAPPDATA].filter(Boolean);
  const known = process.platform === 'darwin' ? [['Brave', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'], ['Chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'], ['Edge', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge']]
    : process.platform !== 'win32' ? [['Brave', '/usr/bin/brave-browser'], ['Chrome', '/usr/bin/google-chrome'], ['Chromium', '/usr/bin/chromium']]
    : [['Brave', 'BraveSoftware/Brave-Browser/Application/brave.exe'], ['Chrome', 'Google/Chrome/Application/chrome.exe'], ['Edge', 'Microsoft/Edge/Application/msedge.exe']]
      .flatMap(([name, file]) => roots.map(root => [name, path.join(root, file)]));
  const found = known.find(([, file]) => exists(file));
  return found ? {name:found[0], path:found[1]} : null;
}

const sameSite = {Strict:'strict', Lax:'lax', None:'no_restriction'};
// Host-only cookies must not carry a domain, or Chromium widens them to subdomains.
function electronCookie(cookie) {
  const host = String(cookie?.domain || '').replace(/^\./, '');
  if (!cookie?.name || !host || cookie.partitionKey) return null; // Electron cannot set partitioned cookies.
  return {
    url:(cookie.secure ? 'https://' : 'http://') + host + (cookie.path || '/'),
    name:cookie.name, value:String(cookie.value ?? ''), path:cookie.path || '/',
    secure:!!cookie.secure, httpOnly:!!cookie.httpOnly, sameSite:sameSite[cookie.sameSite] || 'unspecified',
    ...(cookie.domain.startsWith('.') && !cookie.name.startsWith('__Host-') ? {domain:cookie.domain} : {}),
    ...(!cookie.session && Number(cookie.expires) > 0 ? {expirationDate:Number(cookie.expires)} : {}),
  };
}

// Replace, never merge: an older session's cookies must not mix with the new one.
async function importCookies(target, cookies) {
  for (const old of (await target.cookies.get({})).filter(googleCookie)) {
    await target.cookies.remove((old.secure ? 'https://' : 'http://') + old.domain.replace(/^\./, '') + (old.path || '/'), old.name).catch(() => {});
  }
  let imported = 0;
  for (const details of cookies.filter(googleCookie).map(electronCookie).filter(Boolean)) {
    try { await target.cookies.set(details); imported += 1; } catch {}
  }
  await target.cookies.flushStore?.();
  return imported;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const exited = child => child.exitCode !== null && child.exitCode !== undefined || !!child.signalCode;
const inUse = directory => ['lockfile', 'SingletonLock'].some(name => fs.existsSync(path.join(directory, name)));
async function released(child, directory, timeout) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (exited(child) && !inUse(directory)) return true;
    await sleep(150);
  }
  return false;
}

function cdpCall(endpoint, calls) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(endpoint), results = [];
    const fail = () => { clearTimeout(timer); socket.close(); reject(new Error('The sign-in could not be read. Try again.')); };
    const timer = setTimeout(fail, 15000);
    const next = () => {
      if (results.length === calls.length) { clearTimeout(timer); socket.close(); resolve(results); return; }
      socket.send(JSON.stringify({id:results.length + 1, method:calls[results.length]}));
    };
    socket.onopen = next;
    socket.onerror = fail;
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id === results.length + 1) { results.push(message.result || {}); next(); }
    };
  });
}

// The browser reads its own cookies, in a short windowless run that visits no site.
async function readCookies({browser, directory, spawn = spawnProcess}) {
  const portFile = path.join(directory, 'DevToolsActivePort');
  fs.rmSync(portFile, {force:true});
  const child = spawn(browser.path, [`--user-data-dir=${directory}`, '--headless=new', '--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', 'about:blank'], {stdio:'ignore', windowsHide:true});
  let failed = false;
  child.once('error', () => { failed = true; });
  try {
    for (let attempt = 0; attempt < 120 && !failed; attempt += 1) {
      let endpoint = '';
      try {
        const [port, route] = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/);
        if (/^\d+$/.test(port) && /^\/devtools\/browser\/[\w-]+$/.test(route)) endpoint = `ws://127.0.0.1:${port}${route}`;
      } catch {}
      if (endpoint) return (await cdpCall(endpoint, ['Storage.getCookies', 'Browser.close']))[0].cookies || [];
      await sleep(100);
    }
    throw new Error(browser.name + ' could not be read. Try again.');
  } finally {
    if (!failed && !await released(child, directory, 5000)) child.kill();
  }
}

// Ask the window to close as if the person clicked its X, so cookies are saved first.
function closeWindows(pid, spawn = spawnProcess) {
  if (process.platform !== 'win32') { try { process.kill(pid, 'SIGTERM'); } catch {} return; }
  const script = `Add-Type @"
using System;using System.Text;using System.Runtime.InteropServices;
public class VellumClose{public delegate bool P(IntPtr h,IntPtr l);
[DllImport("user32.dll")]public static extern bool EnumWindows(P p,IntPtr l);
[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
[DllImport("user32.dll")]public static extern bool IsWindowVisible(IntPtr h);
[DllImport("user32.dll",CharSet=CharSet.Unicode)]public static extern int GetClassName(IntPtr h,StringBuilder s,int n);
[DllImport("user32.dll")]public static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l);
public static void Close(uint pid){EnumWindows((h,l)=>{uint p;GetWindowThreadProcessId(h,out p);var c=new StringBuilder(64);GetClassName(h,c,64);
if(p==pid&&IsWindowVisible(h)&&c.ToString()=="Chrome_WidgetWin_1")PostMessage(h,0x0010,IntPtr.Zero,IntPtr.Zero);return true;},IntPtr.Zero);}}
"@
[VellumClose]::Close(${Number(pid)})`;
  spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {stdio:'ignore', windowsHide:true}).on?.('error', () => {});
}

// `result` settles once the window closes, whether the person closed it or
// pressed Done in Vellum.
function startSignIn({browser, directory, url, target, spawn = spawnProcess, read = readCookies}) {
  fs.mkdirSync(directory, {recursive:true});
  const child = spawn(browser.path, [`--user-data-dir=${directory}`, '--no-first-run', '--no-default-browser-check', '--new-window', url], {stdio:'ignore'});
  let cancelled = false, failed = false;
  child.once('error', () => { failed = true; });
  const run = async () => {
    while (!exited(child) && !failed) await sleep(200);
    if (failed) throw new Error(browser.name + ' could not be started.');
    while (inUse(directory) && !cancelled) await sleep(200);
    if (cancelled) return {cancelled:true};
    const cookies = await read({browser, directory, spawn});
    if (!signedIn(cookies)) throw new Error('You are not signed in to Google in ' + browser.name + ' yet. Try again and finish signing in first.');
    return {imported:await importCookies(target, cookies)};
  };
  return {
    result:run(),
    async finish() { closeWindows(child.pid, spawn); if (!await released(child, directory, 8000)) child.kill(); },
    cancel() { cancelled = true; child.kill(); },
  };
}

module.exports = {signInBlocked, signInReturn, findSignInBrowser, electronCookie, importCookies, readCookies, startSignIn, signedIn};
