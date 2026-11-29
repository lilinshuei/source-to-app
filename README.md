<div align="center">

<img src="assets/banner.svg" alt="source-to-app · desktop packaging and release pipeline" width="100%">

<h1>source-to-app 2.1 · Reliable Desktop Packaging & Release</h1>

<p><b>From source code to a verified, signed, double-click-ready app.</b></p>

<p>Electron / Electron Forge / Tauri packaging with mirror and long-path healing, artifact manifests, size reports, launch smoke tests, SBOM, signing and customer delivery bundles — now with structured errors, deep Doctor checks, drift detection and diagnostics.</p>

[![validate](https://github.com/lilinshuei/source-to-app/actions/workflows/validate.yml/badge.svg)](https://github.com/lilinshuei/source-to-app/actions/workflows/validate.yml)
[![Version](https://img.shields.io/badge/version-2.1.0-6f42c1?style=flat-square)](CHANGELOG.md)
[![License](https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square)](LICENSE)
[![npm](https://img.shields.io/npm/v/source-to-app?style=flat-square)](https://www.npmjs.com/package/source-to-app)
[![dsh-plugin](https://img.shields.io/badge/topic-dsh--plugin-1f6feb?style=flat-square)](https://github.com/topics/dsh-plugin)
[![Runtime deps](https://img.shields.io/badge/runtime%20deps-0-lightgrey?style=flat-square)](#requirements)
[![Platforms](https://img.shields.io/badge/platform-win%20%7C%20mac%20%7C%20linux-0969da?style=flat-square)](#platforms)

[English](README.md) · [简体中文](README.zh-CN.md)

</div>

---

## The problem

`npm run dev` working on your machine does not mean someone else can double-click the app. Hand the repo to a non-technical person and the gap is mirrors, the 260-character Windows path limit, antivirus blocking cache cleanup, key files silently missing from the package, or an installer that produces an app which crashes on first launch.

source-to-app splits the journey into evidence-backed steps: preflight, one-command packaging, artifact inspection, size analysis, launch smoke test, build manifest, and an optional release bundle with SBOM, provenance, signing and update metadata.

## What you get

- **10-second preflight** — Node, disk, path length, mirrors, package manager, builder, target platform and leftovers from the last build.
- **Project auto-detection** — npm / pnpm / yarn; electron-builder / Electron Forge / Tauri / generic scripts.
- **Environment healing** — regional mirrors, short-path junctions and safe cache parking, scoped to the build subprocess.
- **Real artifact checks** — required files, ASAR freshness, per-file SHA-256, size breakdown and duplicate detection.
- **Launch smoke test** — starts the app in an isolated profile, checks that it stays alive or exits as expected, and captures logs.
- **Build evidence manifest** — Git commit, lockfile hashes, tool versions, target, artifact hashes, smoke result and signature status.
- **Release closed loop** — CycloneDX SBOM, SLSA-style provenance, Windows/macOS signing hooks, update metadata validation and customer delivery archives.
- **Safe rollback** — parked directories are recorded and restored on failure when the original path is still free.

## What's new in 2.1

- **Structured failures** — error codes, confidence, evidence and safe/confirm suggested actions.
- **Deep Doctor** — toolchain, lockfile, disk, path, native-module, cache, network and signing checks.
- **Fingerprint drift detection** — compares the current build with the last successful toolchain/source fingerprint.
- **Diagnostic bundles** — sanitized logs, Doctor output, fingerprint and artifact summary on failure.
- **Success score** — a 0–100 evidence-completeness score, explicitly not a probability guarantee.
- **Fresh electron-builder output directories** — avoids Windows `EBUSY` failures caused by locked previous artifacts.
- **Real Electron fixture CI** — Windows, macOS and Linux builds with deterministic launch smoke tests.

See [the reliability guide](references/reliability.md) for the full workflow.

## Install

### From npm (recommended)

```powershell
dsh plugin --profile web add source-to-app
```

Use this for the latest registry release. In the DSH desktop "Add plugin" dialog, enter only the package name.

### From GitHub

```powershell
dsh plugin --profile web add github:lilinshuei/source-to-app
```

Use this to track the latest source, or when npm is unavailable. Use `--profile desktop` for the desktop app; restart DSH after installing.

### Manual install

```bash
git clone https://github.com/lilinshuei/source-to-app.git
mkdir -p ~/.dsh/skills
cp -r source-to-app ~/.dsh/skills/
```

The final path is `~/.dsh/skills/source-to-app/SKILL.md`.

## Quick start

### 1. Add a config file

Copy `.source-to-app.example.json` to your project root as `.source-to-app.json` and adjust it. CLI flags override the file.

```json
{
  "desktopDir": "apps/desktop",
  "packageManager": "auto",
  "builder": "auto",
  "script": "package",
  "mode": "dir",
  "targets": ["win-x64"],
  "unsigned": true,
  "expectedFiles": ["resources/app.asar"],
  "expectInAsar": ["new-build-marker"],
  "smoke": {
    "enabled": true,
    "timeoutMs": 10000,
    "expectAlive": true,
    "isolateProfile": true
  }
}
```

### 2. Preflight

```bash
node scripts/preflight.mjs --project-root . --desktop-dir apps/desktop
```

Exit codes: `0` ready, `1` blocker, `2` warnings only.

### 3. Package and smoke-test

```bash
node scripts/package.mjs \
  --project-root . \
  --desktop-dir apps/desktop \
  --target win-x64 \
  --mode dir
```

The command builds, inspects the artifact, prints a size report, launches the app in an isolated profile, and writes evidence to `.source-to-app-reports/`.

### 4. Verify the artifact again

```bash
node scripts/verify-artifact.mjs \
  --artifact apps/desktop/dist \
  --manifest .source-to-app-reports/win-x64-manifest.json \
  --expect-in-asar "new-build-marker" \
  --size-report \
  --json
```

### 5. Build a release bundle

```bash
node scripts/package.mjs \
  --project-root . \
  --target win-x64 \
  --mode installer \
  --sbom \
  --provenance \
  --updates \
  --delivery
```

Add `--sign` when signing credentials are available in the environment, or `--dry-run-sign` to inspect the planned signing commands without executing them.

## Configuration

| Key | Meaning | Default |
|---|---|---|
| `desktopDir` | Desktop package directory | `apps/desktop` |
| `packageManager` | `auto`, `npm`, `pnpm`, `yarn` | auto-detected |
| `builder` | `auto`, `electron-builder`, `electron-forge`, `tauri`, `generic` | auto-detected |
| `script` | Package script name | `package` |
| `mode` | `dir` or `installer` | `dir` |
| `targets` | Target list; first is the default | current platform/arch |
| `targetStyle` | `positional` or `flags` | `positional` |
| `unsigned` | Skip code signing | `true` |
| `expectedFiles` | Required artifact-relative paths | `[]` |
| `expectInAsar` | Strings that must exist in `resources/app.asar` | `[]` |
| `smoke.enabled` | Run the launch smoke test | `true` |
| `smoke.executable` | Override executable auto-detection | auto |
| `smoke.args` | Arguments passed to the app | `[]` |
| `smoke.timeoutMs` | Alive/exit timeout | `10000` |
| `smoke.expectAlive` | Require the process to stay alive | `true` |
| `smoke.expectExit` | Require a specific exit code instead | `null` |
| `size.topN` | Number of entries in size tables | `20` |
| `rollbackOnFailure` | Restore parked directories after failure | `true` |
| `sbom.enabled` | Generate CycloneDX SBOM | `false` |
| `signing.enabled` | Enable signing hooks | `false` |
| `provenance.enabled` | Generate SLSA-style provenance | `false` |
| `updates.enabled` | Validate update metadata | `false` |
| `delivery.enabled` | Create a customer delivery archive | `false` |

Secrets never belong in this file. Signing passwords and Apple credentials are read from environment variables or CI secrets.

## Reliability commands

```bash
# Fast preflight as JSON
node scripts/preflight.mjs --project-root . --json

# Deep environment and toolchain check
node scripts/doctor.mjs --project-root . --desktop-dir apps/desktop

# Build with machine-readable final output
node scripts/package.mjs --project-root . --target win-x64 --json

# Collect a sanitized diagnostic bundle after a failure
node scripts/diagnose.mjs --project-root . --log build.log --skip-network --json
```

Reports are written to `.source-to-app-reports/`:

- `<target>-doctor.json`
- `<target>-fingerprint.json` / `<target>-fingerprint-diff.json`
- `<target>-failure.json` / `<target>-diagnostic.json`
- `<target>-score.json`
- `last-success.json`

## Platforms

| Target | Platform | Notes |
|---|---|---|
| `win-x64` | Windows x64 | Primary local path |
| `win-arm64` | Windows ARM64 | Prefer a Windows ARM runner or a toolchain that supports cross-building |
| `mac-x64` | macOS Intel | Build/sign/notarize on macOS CI |
| `mac-arm64` | macOS Apple Silicon | Build/sign/notarize on macOS CI |
| `mac-universal` | macOS universal | Requires toolchain support |
| `linux-x64` | Linux x64 | AppImage / deb / tar depending on builder |
| `linux-arm64` | Linux ARM64 | Prefer a matching ARM runner |

Tauri targets are mapped to Rust triples automatically. See [the CI matrix guide](references/ci-matrix.md) for GitHub Actions examples, signing secrets and provenance attestation.

## Limits

- It does not fix bugs in your application; it handles the packaging and release path.
- A successful smoke test is not a full functional test. Add your own integration suite.
- Signing and notarization require valid certificates, credentials and the matching OS runner; this repository cannot verify them on every platform.
- The sandbox and permission controls of the host still apply. The Skill does not provide OS-level isolation.
- Only package projects and assets you own or are authorized to distribute.

## Requirements

| Item | Requirement |
|---|---|
| Runtime | Node.js ≥ 20; Node 22 recommended |
| Package manager | npm, pnpm or yarn |
| Project type | Electron, Electron Forge, Tauri or a script-driven desktop build |
| OS | Windows for the full local path; macOS/Linux through compatible runners |
| Signing | Optional; certificates and credentials supplied by the user |

## What's in the repo

```
source-to-app/
├── scripts/
│   ├── preflight.mjs
│   ├── package.mjs
│   ├── verify-artifact.mjs
│   ├── config.mjs
│   ├── artifact-utils.mjs
│   ├── manifest.mjs
│   ├── size-report.mjs
│   ├── smoke-test.mjs
│   ├── sbom.mjs
│   ├── sign-artifact.mjs
│   ├── provenance.mjs
│   ├── update-metadata.mjs
│   ├── delivery-package.mjs
│   ├── errors.mjs
│   ├── doctor.mjs
│   ├── fingerprint.mjs
│   ├── diagnose.mjs
│   └── score.mjs
├── references/
│   ├── pitfalls.md
│   ├── ci-matrix.md
│   └── reliability.md
├── tools/
│   ├── validate.mjs
│   ├── smoke.mjs
│   └── test-pipeline.mjs
├── fixtures/electron-minimal/
├── .github/workflows/fixtures.yml
├── .source-to-app.example.json
├── lib/index.js
├── cordis.patch.yml
└── README.md
```

## Security & privacy

- **Zero telemetry** — no usage reporting, no analytics, no external calls.
- **Local execution** — network access only happens inside package managers or download commands you run.
- **No file deletion** — build directories are parked, recorded and restored on failure when possible.
- **No credentials** — the repo contains no accounts, tokens, cookies or absolute local paths. Signing secrets stay in environment variables or CI secrets.
- **Safe build variables** — critical variables such as `NODE_OPTIONS`, `PATH` and `HOME` cannot be overridden through build configuration.
- **Honest evidence** — manifests record what was built; they do not claim that a local command is host execution or that a policy sandbox is OS isolation.

Report issues privately via [SECURITY.md](SECURITY.md).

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
