# 多平台 CI 矩阵

本 Skill 不假设你本机同时拥有 Windows、macOS 和 Linux。推荐把「本地一条命令」和「CI 矩阵」共用同一套 `scripts/package.mjs`，本地负责快速验证，CI 负责完整平台产物。

## 目标命名

| target | 平台 | 架构 |
|---|---|---|
| `win-x64` | Windows | x64 |
| `win-arm64` | Windows | ARM64（通常需要 Windows ARM runner 或支持交叉构建的工具链） |
| `mac-x64` | macOS | Intel |
| `mac-arm64` | macOS | Apple Silicon |
| `mac-universal` | macOS | universal |
| `linux-x64` | Linux | x64 |
| `linux-arm64` | Linux | ARM64 |

Tauri 会自动映射成 Rust target triple，例如 `mac-arm64` → `aarch64-apple-darwin`。

## Electron 示例

把下面 workflow 放进你的桌面项目仓库。示例假设 Skill 放在 `.skills/source-to-app/`，桌面端在 `apps/desktop`。

```yaml
name: desktop-release

on:
  workflow_dispatch:
  push:
    tags: ['v*']

permissions:
  contents: write
  id-token: write
  attestations: write

jobs:
  build:
    strategy:
      fail-fast: false
      matrix:
        include:
          - os: windows-latest
            target: win-x64
            pattern: dist/*.exe
          - os: macos-latest
            target: mac-arm64
            pattern: dist/*.dmg
          - os: macos-latest
            target: mac-x64
            pattern: dist/*.dmg
          - os: ubuntu-latest
            target: linux-x64
            pattern: dist/*.AppImage
    runs-on: ${{ matrix.os }}
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: '22'
      - uses: pnpm/action-setup@v4
        with:
          version: 10
      - run: pnpm install --frozen-lockfile
      - name: Package
        run: |
          node .skills/source-to-app/scripts/preflight.mjs \
            --project-root . --desktop-dir apps/desktop --target ${{ matrix.target }}
          node .skills/source-to-app/scripts/package.mjs \
            --project-root . --desktop-dir apps/desktop --target ${{ matrix.target }} \
            --package-manager pnpm --target-style flags --no-smoke
      - uses: actions/upload-artifact@v4
        with:
          name: ${{ matrix.target }}
          path: |
            ${{ matrix.pattern }}
            .source-to-app-reports/*
          if-no-files-found: error
      - uses: actions/attest-build-provenance@v2
        with:
          subject-path: ${{ matrix.pattern }}
```

`mac-x64` 在 Apple Silicon runner 上是否可完整构建、签名和公证，取决于你的 Electron 工具链；如果需要 Intel 专属验证，把该矩阵项换成你账号可用的 Intel macOS runner label。GitHub runner label 会随平台变化，复制后请按当前官方列表调整。

## Tauri 示例

Tauri 项目把 `builder` 设为 `tauri`，或让脚本自动识别 `src-tauri/`：

```bash
node .skills/source-to-app/scripts/package.mjs \
  --project-root . --desktop-dir apps/desktop \
  --builder tauri --target mac-universal --mode installer
```

Tauri 会使用对应 Rust target triple。`--mode dir` 会传 `--no-bundle`，只产出可执行文件；`--mode installer` 会按 Tauri 配置生成 dmg / msi / AppImage 等 bundle。

## 签名与 provenance

签名密钥不要写进仓库或 `.source-to-app.json`。在 CI 中通过 Secret 注入：

- Windows：Authenticode 证书 PFX 与密码。
- macOS：Developer ID Application 证书、`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`。
- 发布产物后可用 `actions/attest-build-provenance` 为上传的 artifact 生成 SLSA provenance。

本仓库提供的是构建、证据清单和 CI 组织方式；实际签名/公证是否成功，必须在对应平台的 CI runner 上验证。
