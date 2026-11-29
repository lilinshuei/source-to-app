<div align="center">

<img src="assets/banner.svg" alt="source-to-app · 桌面打包与发布管线" width="100%">

<h1>source-to-app 2.1 · 可靠的桌面打包与发布</h1>

<p><b>从源码到可验证、可签名、双击即用的程序。</b></p>

<p>Electron / Electron Forge / Tauri 打包：自动处理镜像、长路径与缓存，提供证据清单、体积报告、启动冒烟、SBOM、签名和客户交付包；2.1 再增加结构化错误、深度 Doctor、工具链漂移检测和诊断包。</p>

[![validate](https://github.com/lilinshuei/source-to-app/actions/workflows/validate.yml/badge.svg)](https://github.com/lilinshuei/source-to-app/actions/workflows/validate.yml)
[![Version](https://img.shields.io/badge/version-2.1.0-6f42c1?style=flat-square)](CHANGELOG.md)
[![License](https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square)](LICENSE)
[![npm](https://img.shields.io/npm/v/source-to-app?style=flat-square)](https://www.npmjs.com/package/source-to-app)
[![dsh-plugin](https://img.shields.io/badge/topic-dsh--plugin-1f6feb?style=flat-square)](https://github.com/topics/dsh-plugin)
[![Runtime deps](https://img.shields.io/badge/runtime%20deps-0-lightgrey?style=flat-square)](#环境要求)
[![Platforms](https://img.shields.io/badge/platform-win%20%7C%20mac%20%7C%20linux-0969da?style=flat-square)](#支持平台)

[English](README.md) · [简体中文](README.zh-CN.md)

</div>

---

## 它解决什么问题

开发时 `npm run dev` 一切正常，不代表别人双击就能用。把仓库交给不懂技术的人，中间隔着镜像下载、Windows 260 字符路径、构建清缓存被拦、关键文件静默漏打，以及“安装包打出来了，但程序首次启动就崩”。

source-to-app 把这段路拆成有证据的几步：体检、一条命令打包、产物检查、体积分析、启动冒烟、构建清单，以及可选的 SBOM、provenance、签名、更新元数据和客户交付包。

## 你会得到什么

- **10 秒体检** — Node、磁盘、路径、镜像、包管理器、构建器、目标平台和上次残留，开打前先暴露。
- **项目自适应** — 自动识别 npm / pnpm / yarn，以及 electron-builder / Electron Forge / Tauri / 通用脚本。
- **环境坑处理** — 国内镜像、短路径 junction、缓存安全暂存，全部只影响构建子进程。
- **真验货** — 关键文件、ASAR 新鲜度、逐文件 SHA-256、体积构成和重复文件。
- **启动冒烟** — 在隔离配置目录里真正启动程序，检查是否存活、是否立即崩溃，并采集日志。
- **构建证据清单** — Git commit、lockfile 哈希、工具版本、目标平台、产物哈希、冒烟结果和签名状态。
- **发布闭环** — CycloneDX SBOM、SLSA 风格 provenance、Windows/macOS 签名钩子、更新元数据校验和客户交付包。
- **失败可回滚** — 暂存目录有清单；失败且原路径仍空闲时自动恢复。

## 2.1 更新了什么

- **结构化失败**：错误码、置信度、证据，以及安全自动修复 / 需人工确认的建议动作。
- **深度 Doctor**：检查工具链、锁文件、磁盘、路径、原生模块、缓存、网络和签名前提。
- **工具链漂移检测**：把当前构建与上次成功构建的 Node、包管理器、构建器、锁文件和 Git 状态对比。
- **诊断包**：失败时自动收集脱敏日志、Doctor、指纹和产物摘要。
- **成功评分**：0–100 证据完整度，明确不是成功率概率。
- **独立构建输出目录**：electron-builder 不再覆盖旧 `dist`，减少 Windows `EBUSY` 文件锁。
- **真实 Electron Fixture CI**：Windows、macOS、Linux 真构建，并做确定性启动冒烟。

完整说明见[可靠性指南](references/reliability.md)。

## 安装

### 从 npm 安装（推荐）

```powershell
dsh plugin --profile web add source-to-app
```

用于安装 registry 上的最新稳定版。DSH 桌面端「添加插件」窗口里只填包名。

### 从 GitHub 安装

```powershell
dsh plugin --profile web add github:lilinshuei/source-to-app
```

用于跟踪最新源码，或 npm 不可用时。桌面端把 `web` 换成 `desktop`；装完重启 DSH。

### 手动安装

```bash
git clone https://github.com/lilinshuei/source-to-app.git
mkdir -p ~/.dsh/skills
cp -r source-to-app ~/.dsh/skills/
```

最终路径：`~/.dsh/skills/source-to-app/SKILL.md`。

## 快速上手

### 1. 放一份配置

把 `.source-to-app.example.json` 复制到项目根，改名为 `.source-to-app.json`。命令行参数优先于配置文件。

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

### 2. 先体检

```bash
node scripts/preflight.mjs --project-root . --desktop-dir apps/desktop
```

退出码：`0` 就绪；`1` 有阻塞；`2` 只有警告。

### 3. 打包并冒烟

```bash
node scripts/package.mjs \
  --project-root . \
  --desktop-dir apps/desktop \
  --target win-x64 \
  --mode dir
```

命令会构建、检查产物、打印体积报告、在隔离配置目录里启动程序，并把证据写到 `.source-to-app-reports/`。

### 4. 再验一次货

```bash
node scripts/verify-artifact.mjs \
  --artifact apps/desktop/dist \
  --manifest .source-to-app-reports/win-x64-manifest.json \
  --expect-in-asar "new-build-marker" \
  --size-report \
  --json
```

### 5. 出发布包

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

有签名凭据时加 `--sign`；只想查看签名计划时加 `--dry-run-sign`。

## 配置说明

| 配置 | 作用 | 默认 |
|---|---|---|
| `desktopDir` | 桌面端 package 目录 | `apps/desktop` |
| `packageManager` | `auto` / `npm` / `pnpm` / `yarn` | 自动识别 |
| `builder` | `auto` / `electron-builder` / `electron-forge` / `tauri` / `generic` | 自动识别 |
| `script` | 打包脚本名 | `package` |
| `mode` | `dir` 或 `installer` | `dir` |
| `targets` | 目标列表，第一个为默认 | 当前平台/架构 |
| `targetStyle` | `positional` 或 `flags` | `positional` |
| `unsigned` | 跳过签名 | `true` |
| `expectedFiles` | 产物内必须存在的相对路径 | `[]` |
| `expectInAsar` | `resources/app.asar` 中必须出现的字符串 | `[]` |
| `smoke.enabled` | 是否做启动冒烟 | `true` |
| `smoke.executable` | 手动指定可执行文件 | 自动识别 |
| `smoke.args` | 传给程序的参数 | `[]` |
| `smoke.timeoutMs` | 存活/退出超时 | `10000` |
| `smoke.expectAlive` | 要求进程保持存活 | `true` |
| `smoke.expectExit` | 改为要求指定退出码 | `null` |
| `size.topN` | 体积表格条数 | `20` |
| `rollbackOnFailure` | 失败时恢复暂存目录 | `true` |
| `sbom.enabled` | 生成 CycloneDX SBOM | `false` |
| `signing.enabled` | 启用签名钩子 | `false` |
| `provenance.enabled` | 生成 SLSA 风格 provenance | `false` |
| `updates.enabled` | 校验更新元数据 | `false` |
| `delivery.enabled` | 生成客户交付包 | `false` |

签名密码、Apple 凭证等秘密只从环境变量或 CI Secret 读取，不能写进这个配置文件。

## 可靠性命令

```bash
# 快速体检，输出 JSON
node scripts/preflight.mjs --project-root . --json

# 深度环境与工具链检查
node scripts/doctor.mjs --project-root . --desktop-dir apps/desktop

# 构建并输出机器可读结果
node scripts/package.mjs --project-root . --target win-x64 --json

# 失败后收集脱敏诊断包
node scripts/diagnose.mjs --project-root . --log build.log --skip-network --json
```

报告写入 `.source-to-app-reports/`：

- `<target>-doctor.json`
- `<target>-fingerprint.json` / `<target>-fingerprint-diff.json`
- `<target>-failure.json` / `<target>-diagnostic.json`
- `<target>-score.json`
- `last-success.json`

## 支持平台

| target | 平台 | 说明 |
|---|---|---|
| `win-x64` | Windows x64 | 本地主路径 |
| `win-arm64` | Windows ARM64 | 建议 Windows ARM runner 或支持交叉构建的工具链 |
| `mac-x64` | macOS Intel | 在 macOS CI 上构建、签名、公证 |
| `mac-arm64` | macOS Apple Silicon | 在 macOS CI 上构建、签名、公证 |
| `mac-universal` | macOS universal | 需要工具链支持 |
| `linux-x64` | Linux x64 | 按构建器产出 AppImage / deb / tar |
| `linux-arm64` | Linux ARM64 | 建议匹配的 ARM runner |

Tauri 会自动映射 Rust target triple。GitHub Actions、签名 Secret 和 provenance 示例见 [CI 矩阵指南](references/ci-matrix.md)。

## 能力边界

- 它不修复项目业务代码，只处理打包与发布链路。
- 冒烟通过不等于功能测试完整，正式项目仍要跑自己的集成测试。
- 签名和公证需要有效证书、凭据和对应操作系统 runner；仓库无法在所有平台上替用户验证。
- 沙箱与权限仍由宿主控制，这个 Skill 不提供 OS 级隔离。
- 只打包自己拥有或已获授权的项目和素材。

## 环境要求

| 项 | 要求 |
|---|---|
| 运行时 | Node.js ≥ 20，建议 22 |
| 包管理器 | npm、pnpm 或 yarn |
| 项目类型 | Electron、Electron Forge、Tauri 或脚本驱动的桌面构建 |
| 操作系统 | Windows 本地完整路径；macOS/Linux 通过对应 runner |
| 签名 | 可选；证书与凭据由用户提供 |

## 仓库里有什么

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

## 安全与隐私

- **零遥测**：不上报使用数据、不内置统计、不访问外部接口。
- **本地执行**：需要联网时只发生在你自己执行的包管理器或下载命令里。
- **不删文件**：构建目录先挪到暂存区，失败时尽量恢复。
- **无凭据**：仓库不包含账号、令牌、Cookie 或本机绝对路径；签名秘密只放环境变量或 CI Secret。
- **构建变量白名单**：`NODE_OPTIONS`、`PATH`、`HOME` 等关键变量不能通过配置覆盖。
- **证据诚实**：manifest 记录真实构建信息，不把本地命令冒充宿主执行，也不把策略沙箱说成 OS 隔离。

发现问题请按 [SECURITY.md](SECURITY.md) 私下报告。

## 同系列 Skill

| Skill | 一句话 |
|---|---|
| **[novel-atlas](https://github.com/lilinshuei/novel-atlas)** | 把一本小说，变成一座可以走进去的世界。 |
| **[pc-privacy-shield](https://github.com/lilinshuei/pc-privacy-shield)** | 你的屏幕看得见，别人的截屏看不见。 |
| **[blank-workbench](https://github.com/lilinshuei/blank-workbench)** | 一句话，得到一个能直接干活的工作台。 |
| **[task-complete-chime](https://github.com/lilinshuei/task-complete-chime)** | 任务跑完了，别再盯着屏幕等。 |
| **[phone-media-transfer-android-app](https://github.com/lilinshuei/phone-media-transfer-android-app)** | App 说找不到文件夹？那就从电脑直接送进去。 |

## License

MIT © 2026 lilinshuei。本 Skill 为原创设计；第三方依赖与素材在各自目录内单独标注。

---

如果它替你省下了时间，点一个 **Star**，让更多人找到它。
