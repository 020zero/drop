# Contributing

Thank you for helping. Bug reports, sites that stopped working, documentation and code are all welcome.

## What DROP will not do

Changes that get around DRM, logins, paywalls, regional limits, bot checks or rate limits are not accepted. That includes reading browser cookies, asking for passwords and pretending to be a real browser. If a site only shows something to signed-in accounts, DROP says so.

## Report a site that does not work

1. Run `powershell -ExecutionPolicy Bypass -File scripts\update-ytdlp.ps1` and restart. This is the usual fix.
2. Check [Platforms](docs/PLATFORMS.md).
3. Open an issue with a **public** link that you may download. Do not post private links.

## Set up

You need Windows 10 or 11, Python 3.11 or newer, and Google Chrome for the browser tests.

```powershell
git clone https://github.com/020zero/drop.git
cd drop
.\setup.bat
powershell -ExecutionPolicy Bypass -File scripts\dev.ps1
```

This opens the interface with hot reload at <http://localhost:3000>.

## Test

```powershell
powershell -ExecutionPolicy Bypass -File scripts\test.ps1
```

```powershell
cd web; npm run typecheck; npm run build; npm run test:e2e
```

[The website](docs/WEBSITE.md) has tests of its own:

```powershell
cd web; npm run build:site; npm run test:site -- --project chrome
```

If `npm` is not found, use the copy that setup downloaded: `$env:Path = "$PWD\.tools\node;$env:Path"` in the project folder.

The tests need no accounts and visit no real sites. They serve real media files from your own computer and check the results with FFprobe. Set `DROP_LIVE=1` to also try real links. Those tests depend on other sites, so they do not run automatically.

## Pull requests

- Keep one topic per pull request, and explain what changes for the person using DROP.
- Add a test that fails without your change.
- A control in the interface must do what it says. If a source cannot provide something, disable the control and say why.
- Output choices live in `web/lib/outputs.ts`, and the server checks them again in `backend/app/models.py`. Change both. The website's version of the same rules is in `web/lib/engine/browser/plan.ts`.
- List a site as working in `docs/PLATFORMS.md` only after you downloaded a file from it and looked at the file.
- New dependencies need a license that is compatible with GPL-3.0, and a line in `THIRD_PARTY_NOTICES.md`.

## Release a version

1. Set the version in `web/package.json`, and describe it in `CHANGELOG.md` and `docs/releases/<version>.md`.
2. Push a tag such as `v1.0.1`. GitHub runs every test, builds the portable version and prepares a draft release.
3. Download the ZIP from the draft, try it, and publish the draft.

By contributing you agree that your work is licensed under GPL-3.0-or-later. Everyone follows the [Code of Conduct](CODE_OF_CONDUCT.md).
