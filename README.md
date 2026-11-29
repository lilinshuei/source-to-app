<div align="center">

<img src="assets/banner.svg" alt="source-to-app · desktop packaging" width="100%">

<h1>source-to-app · Desktop Packaging</h1>

<p><b>From source code to double-click ready — one command away.</b></p>

<p>Electron / Node desktop packaging: mirrors, long paths and cache cleanup handled, then a real inspection of what actually made it into the build.</p>

[![validate](https://github.com/lilinshuei/source-to-app/actions/workflows/validate.yml/badge.svg)](https://github.com/lilinshuei/source-to-app/actions/workflows/validate.yml)
[![License](https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square)](LICENSE)
[![npm](https://img.shields.io/npm/v/source-to-app?style=flat-square)](https://www.npmjs.com/package/source-to-app)
[![dsh-plugin](https://img.shields.io/badge/topic-dsh--plugin-1f6feb?style=flat-square)](https://github.com/topics/dsh-plugin)
[![Runtime deps](https://img.shields.io/badge/runtime%20deps-0-lightgrey?style=flat-square)](#requirements)

[English](README.md) · [简体中文](README.zh-CN.md)

</div>

---

## The problem

`npm run dev` working on your machine does not mean someone else can double-click the app. Hand the repo to a non-technical person and the gap is mirrors, the 260-character Windows path limit, antivirus blocking cache cleanup, and key files silently missing from the package.

This skill splits the journey into three steps: a 10-second preflight, one command to package, and a real inspection of the artifact. It does not declare success because the command exited 0 — it checks file count, size, required files, and whether the code inside `app.asar` is actually fresh.

## What you get

- **10-second preflight** — Node version, disk space, path length, mirrors, package manager and leftovers from the last build, surfaced before you start.
- **Environment pitfalls handled** — regional mirrors, long-path workarounds and blocked cache cleanup each have a fix; no need to memorize environment variables.
- **One packaging command** — preflight → configure → build → package, without babysitting.
- **Real artifact checks** — file count, total size, required files present, and code inside `app.asar` genuinely fresh.
- **Safe and reversible** — moved directories go to a staging area instead of being deleted; safety switches are scoped to the build subprocess.

## Install

### One-line npm install (recommended)

```powershell
dsh plugin --profile web add source-to-app
```

In the DSH desktop "Add plugin" dialog, enter only the package name `source-to-app` — do not paste the whole command.

The package is published to the npm registry: shortest command, no GitHub access required. Use `--profile desktop` for the desktop app; restart DSH after installing.

### Install from GitHub

```powershell
dsh plugin --profile web add github:lilinshuei/source-to-app
```

Use this to track the latest commit, or when npm is slow.

### Manual install

```bash
git clone https://github.com/lilinshuei/source-to-app.git
mkdir -p ~/.dsh/skills
cp -r source-to-app ~/.dsh/skills/
```

The final path is `~/.dsh/skills/source-to-app/SKILL.md`. The repo root is the skill itself; there is no subdirectory to hunt for.

## Quick start

### 1. Preflight

```bash
node scripts/preflight.mjs --project-root <project-root>
```

✓ pass / ! warning / ✗ blocker — know within 10 seconds whether you can build.

### 2. Package

```bash
node scripts/package.mjs --project-root <project-root> --desktop-dir apps/desktop --mode dir
```

Use `dir` for internal testing; for customers, decide on an installer based on size.

### 3. Verify

```bash
node scripts/verify-artifact.mjs --artifact <artifact-dir> --expect resources/model.bin
```

Do not trust the exit code alone — check required files and code freshness.

## Limits

- It does not fix bugs in your application; it only handles environment and configuration issues in the packaging chain.
- NSIS is not recommended for installers over 2 GB; the script warns, but the decision is yours.
- It does not provide code-signing certificates and does not bypass SmartScreen.
- Only package projects and assets you own or are authorized to use.

## Requirements

| Item | Requirement |
|---|---|
| Runtime | Node.js ≥ 18 |
| Project type | Electron / Node desktop |
| OS | Windows first; other platforms may need script adjustments |
| Signing certificate | Not bundled; bring your own if you need signing |

## What's in the repo

```
source-to-app/
├── scripts/preflight.mjs
├── scripts/package.mjs
├── scripts/verify-artifact.mjs
├── references/pitfalls.md
├── lib/index.js          # DSH plugin adapter (zero dependencies)
├── cordis.patch.yml      # DSH mount declaration
├── tools/                # repo self-checks + adapter smoke test
└── README.md
```

- scripts/preflight.mjs — environment check before building
- scripts/package.mjs — mirrors, long paths, cache and build orchestration
- scripts/verify-artifact.mjs — file, size and code-freshness checks
- references/pitfalls.md — look up a symptom, find the cause and the fix

## Security & privacy

- **Zero telemetry** — no usage reporting, no analytics, no external calls.
- **Local execution** — everything runs on your machine; network access only happens inside package managers or download commands you run yourself.
- **No file deletion** — scripts follow a "add only, never delete" rule; when cleanup is needed, they explain first and leave a rollback path.
- **No credentials** — the repo contains no accounts, tokens, cookies or absolute local paths. Report issues privately via [SECURITY.md](SECURITY.md).

## More skills in this series

| Skill | One line |
|---|---|
| **[novel-atlas](https://github.com/lilinshuei/novel-atlas)** | Turn a novel into a world you can walk into. |
| **[pc-privacy-shield](https://github.com/lilinshuei/pc-privacy-shield)** | You can see your screen. Their screenshots can't. |
| **[blank-workbench](https://github.com/lilinshuei/blank-workbench)** | One sentence, one workbench you can actually use. |
| **[task-complete-chime](https://github.com/lilinshuei/task-complete-chime)** | Task finished? Stop staring at the screen. |
| **[phone-media-transfer-android-app](https://github.com/lilinshuei/phone-media-transfer-android-app)** | App can't find its folder? Push the files in from your PC. |

## License

MIT © 2026 lilinshuei. Original design; third-party dependencies and assets are attributed in their own directories.

---

If this saved you time, drop a **Star** so more people can find it.
