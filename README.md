# iOS Simulator PR Preview (Cabano)

[![GitHub Marketplace](https://img.shields.io/badge/Marketplace-iOS%20Simulator%20PR%20Preview-7c3aed?logo=github)](https://github.com/marketplace/actions/ios-simulator-pr-preview-cabano)
[![Cabano Cloud Docs](https://img.shields.io/badge/Docs-cabano.app%2Fdocs%2Fcloud-111827)](https://cabano.app/docs/cloud)
[![npm cabano](https://img.shields.io/npm/v/cabano?label=cabano%20CLI)](https://www.npmjs.com/package/cabano)

**Vercel Preview Links, but for iOS pull requests — running on `ubuntu-latest`.**

Build your iOS app (SwiftUI, UIKit, React Native, or managed Expo) on every pull request and post a single, sticky PR comment with a live, tappable iPhone simulator link anyone on your team can open in a browser — no Mac, Xcode, or TestFlight required.

- **One permanent URL per PR:** Subsequent commits update the same live iPhone link in place and keep all pinned reviewer comments.
- **Runs on cheap Linux runners (`ubuntu-latest`):** Compiles remotely on Cabano's Apple Silicon Mac (`--remote` is automatic when Xcode isn't installed), saving 10× on GitHub Actions macOS minutes.
- **Pinned feedback for coding agents:** Reviewers click any spot on the live iPhone screen to leave comments; Claude Code, Cursor, Codex, and Gemini pull them with `cabano feedback` or MCP and ship fixes to the same PR link.
- **Also supports local macOS builds & prebuilt `.app` uploads:** Already building on `macos-latest`? Pass the `.app` path or let the Action build locally with Xcode.
- **Zero dependencies:** Native Node 20 action with no Docker cold start.

> **Read the walkthrough:** [Live iPhone Previews on Every Pull Request (Without macOS CI Runners)](https://cabano.app/blog/ios-pr-previews-github-action/) · [Full CLI & MCP Docs](https://cabano.app/docs/cloud)

---

## Quick start (Linux runner — zero macOS Actions minutes)

1. Create an API key at [cabano.app/console/api-keys](https://cabano.app/console/api-keys).
2. Add it to your repository as a secret named `CABANO_API_KEY` (*Settings → Secrets and variables → Actions*).
3. Add `.github/workflows/ios-preview.yml`:

```yaml
name: iOS PR Preview

on:
  pull_request:
    types: [opened, synchronize, reopened]

permissions:
  contents: read
  pull-requests: write

jobs:
  preview:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: decisiontreesinc/cabano-action@v1
        with:
          api-key: ${{ secrets.CABANO_API_KEY }}
```

On the first push to a PR, the Action builds your app on Cabano's Mac, starts a fresh cloud iPhone simulator, and posts a sticky PR comment with the live link. Every new commit to that PR updates the exact same URL in place.

---

## Upload a prebuilt `.app` from your existing macOS CI

If your workflow already runs `xcodebuild` on `macos-latest`, pass the compiled Simulator `.app` directly so your source never leaves GitHub Actions:

```yaml
jobs:
  preview:
    runs-on: macos-latest
    steps:
      - uses: actions/checkout@v4
      - name: Build for iOS Simulator
        run: >
          xcodebuild -scheme MyApp -sdk iphonesimulator
          -derivedDataPath build build CODE_SIGNING_ALLOWED=NO
      - uses: decisiontreesinc/cabano-action@v1
        with:
          api-key: ${{ secrets.CABANO_API_KEY }}
          path: build/Build/Products/Debug-iphonesimulator/MyApp.app
```

---

## Expo / React Native

Works on `ubuntu-latest` out of the box — Cabano installs your JS dependencies, runs `expo prebuild --platform ios` for managed Expo projects, runs `pod install`, and compiles in `Release` mode so the JavaScript bundle is embedded:

```yaml
- uses: decisiontreesinc/cabano-action@v1
  with:
    api-key: ${{ secrets.CABANO_API_KEY }}
    configuration: Release
```

---

## Inputs

| Input | Default | Description |
| --- | --- | --- |
| `api-key` | `$CABANO_API_KEY` | Cabano API key (required via input or env var). |
| `path` | `.` | Project folder, compiled Simulator `.app`, or `.zip`. |
| `preview` | *(auto on PRs)* | Explicit `prv_...` ID to update. On pull requests, automatically reused from the sticky PR comment. |
| `remote` | *(auto)* | Force remote Mac build (`true` / `false`). Automatic on Linux/Windows runners. |
| `scheme` | *(auto)* | Xcode scheme to build. |
| `workspace` | *(auto)* | Path to `.xcworkspace`. |
| `project` | *(auto)* | Path to `.xcodeproj`. |
| `configuration` | *(auto)* | `Debug` (native) or `Release` (React Native / Expo). |
| `name` | `PR #<n> — <branch>` | Display name shown on the Cabano preview page. |
| `wait` | `true` | Wait for the build and simulator before finishing (`false` passes `--no-wait`). |
| `comment` | `true` | Post/update a sticky PR comment (requires `pull-requests: write`). |
| `github-token` | `${{ github.token }}` | GitHub token for posting PR comments. |
| `cabano-version` | `latest` | Pin a specific `cabano` npm CLI version (e.g. `0.1.4`). |

## Outputs

| Output | Description |
| --- | --- |
| `preview-id` | Cabano preview ID (`prv_...`). |
| `share-url` | Public live iPhone simulator URL (`https://cabano.app/s/...`). |
| `status` | Final preview status (`running`, `queued`, `sleeping`, `build_failed`, `failed`). |
| `open-comments` | Number of open reviewer comments on this preview. |

---

## Publishing to GitHub Marketplace

GitHub Marketplace requires `action.yml` at the root of its own public repository (e.g. `decisiontreesinc/cabano-action`):

1. Push the contents of `github-action/` to a public repository `decisiontreesinc/cabano-action`.
2. Verify tests pass: `npm test`.
3. Draft a new GitHub Release tagged `v1.0.0` (and move the floating `v1` tag to it) and check **Publish this Action to the GitHub Marketplace**.
