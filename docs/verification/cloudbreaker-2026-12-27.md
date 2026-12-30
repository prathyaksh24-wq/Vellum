# Cloudbreaker mountain theme — December 27, 2026

Added the visual Cloudbreaker theme from
[Haaris-7/Cloudbreaker](https://github.com/Haaris-7/Cloudbreaker) to
Settings > Appearance > Static scenes as the `cloudbreaker` scene. The
Cloudbreaker application, its optional usage/context/limits panels, and its
smooth JPEG variant are not included.

## Source and license

- Upstream repository: `https://github.com/Haaris-7/Cloudbreaker`
- Source commit: `bdb888136173f90d7084ef5f7fcf15a57aea96a9`
- Upstream image: `themes/cloudbreaker-evening.png` (3840 x 2400)
- Bundled image: `design/Velllum/uploads/assets/backgrounds/cloudbreaker-evening.png`
- Image SHA-256: `800879d76b75dbcb2be409bf992856d43df8b9655910a4c2eee5869e809d3231`
- License and provenance are bundled beside the image as
  `cloudbreaker-LICENSE.txt` (MIT, Copyright (c) 2026 Haaris-7) and
  `cloudbreaker-provenance.json`.

The image bytes are unchanged from upstream.

## Implementation

- `design/Velllum/uploads/Vellum Default Re-designed.html`: added the
  `cloudbreaker` entry to `BACKGROUND_REGISTRY` with `kind:'image'`, the
  existing `StaticImageBackground` renderer, and the bundled image. Its tokens
  use `cover:'0%'` and `blur:'0px'` to match Vellum's full-brightness static
  scenes.
- Dark palette projected onto Vellum tokens: `#000000` canvas base,
  `#0c0e0f` smoky glass surfaces at `0.84` density, `#f5f5f5` foreground,
  `#cbd0d2` secondary text, `#b1b6b8` faint text, `#4e707f` accent, and
  `#7896a3` gradient end.
- Light palette projects the same blue-grey accents onto a daylight frosted
  `#f4f8fa` surface with darker readable text (`#142125`, `#3f525a`, and a
  contrast-checked `#50646c` faint token).
- `backend/agent/app_actions/settings_runtime.py`: added `cloudbreaker` to
  `BACKGROUND_IDS` and `BACKGROUND_CATALOG`, including the label/description
  used by background name resolution.
- Appearance selection uses the existing `settings.device.update` device
  settings action, registry, static-scene picker row, and device-local
  persistence. No second settings path, dependency, or runtime fetch was
  added.
- Updated `docs/ui-backgrounds.md`, `CHANGELOG.md` (`[Unreleased]`), and
  `backend/agent/harness/interface_changes.yml`.

## Browser evidence

A disposable fixture (`backend/tests/action_parity_live_server.py` extended
with the real `SettingsRuntimeActionService`) was served through the Vite
development entry at 1440 x 1000 and 390 x 844 using headless Edge. No user
profile, provider account, or production backend was used.

- Appearance rendered **four** static-scene options including Cloudbreaker.
- Selecting Cloudbreaker returned an `applied` receipt (`Background changed to
  Cloudbreaker.`) for `settings.device.update`.
- The selected background had `data-background="cloudbreaker"` and dark tone;
  the computed variables were `--ember: #4e707f`, `--accent2: #7896a3`,
  `--bg: #000000`, `--glass: rgba(12,14,15,0.84)`, `--background-cover: 0%`,
  `--background-side-cover: 0%`, and `--background-blur: 0px`.
- The loaded scene image was
  `assets/backgrounds/cloudbreaker-evening.png` (`3840 x 2400`, opacity `1`).
- Reloading the page retained `data-background="cloudbreaker"`.
- No page errors were reported.

Artifacts:

- [Picker at desktop width](cloudbreaker-2026-12-27/picker-desktop.png)
- [Selected Cloudbreaker scene in Appearance](cloudbreaker-2026-12-27/cloudbreaker-desktop.png)
- [Cloudbreaker at narrow width](cloudbreaker-2026-12-27/cloudbreaker-narrow.png)
- [Cloudbreaker home surface without Settings](cloudbreaker-2026-12-27/cloudbreaker-desktop-clean.png)
- [Raw browser check result](cloudbreaker-2026-12-27/result.json)

This check covers the rendered dev entry and disposable fixture, not a live
interaction with the installed desktop app.

## Automated verification

- Focused backend suites (`test_app_action_settings_runtime.py`,
  `test_steering_and_followups.py`, `test_workspace_layout_ui_contract.py`,
  and `test_app_time_regressions.py`): **204 passed**.
- Contract capability check (`pytest backend/tests/test_api.py -k
  capabilities`): **1 passed**. Run with a temporary workspace containing the
  repository plugin manifests because the live workspace backend holds the
  workspace lease during local checks.
- Full frontend suite (`npm.cmd --prefix frontend test`): **98 files, 974
  tests passed**. The jsdom canvas `getContext` messages from
  `desktop-chrome.test.js` are console warnings, not failures.
- Production frontend build (`npm.cmd --prefix frontend run build`): passed.
- Desktop UI build (`npm.cmd --prefix desktop run build`): passed and copied
  the bundled PNG, license, and provenance files into `desktop/resources/ui`.
- `git diff --check`: passed.

## Release verification

The Cloudbreaker backend registration lives in
`backend/agent/app_actions/settings_runtime.py`, so the desktop package must be
built with the backend runtime, not with `--ui-only`. An initial `--ui-only`
publish (`20261227-083848-ff51b01`) shipped the new UI with the previous
backend, which did not recognize `cloudbreaker` and rejected the Appearance
selection. A full `npm.cmd run release` was then run from the main checkout,
rebuilding the UI and backend, repackaging, signing, and publishing
`20261227-084928-ff51b01`. The published release's staged and packaged
`resources/backend-runtime/app/backend/agent/app_actions/settings_runtime.py`
both contain the `cloudbreaker` registry entry and catalog label, and the
packaged `app.asar` contains the Cloudbreaker asset reference.

Backend full-suite runtime tests, physical desktop interaction, and
long-session GPU behavior were not run as part of this verification.
