# 2.1 可靠性层

2.1 的重点不是增加平台，而是让失败更早暴露、更容易归因、更容易安全恢复。

## 机器可读输出

以下命令都支持 `--json`，stdout 只输出 JSON，构建日志与进度写到 stderr：

```bash
node scripts/preflight.mjs --project-root . --json
node scripts/doctor.mjs --project-root . --skip-network --json
node scripts/package.mjs --project-root . --target win-x64 --json
node scripts/verify-artifact.mjs --artifact <dir> --manifest <file> --size-report --json
node scripts/smoke-test.mjs --artifact <dir> --expect-exit 0 --json
```

`package.mjs --json` 的最终结果形如：

```json
{
  "schema": "source-to-app/build-result/v1",
  "ok": true,
  "stage": "complete",
  "target": "win-x64",
  "artifactDir": "...",
  "manifest": "...",
  "score": { "score": 96, "grade": "A" },
  "reportsDir": "..."
}
```

失败时返回 `stage`、结构化 `failure.code`、`suggestedActions` 和诊断包路径。Agent 可以根据 `safe` 字段决定自动执行还是请求人类确认。

## 深度 Doctor

```bash
node scripts/doctor.mjs --project-root . --desktop-dir apps/desktop
```

检查内容：

- Node、npm/pnpm/yarn、Git、Python、cmake、MSBuild、signtool、7z、codesign、notarytool。
- Tauri 的 Rust、Cargo、CLI。
- 磁盘空间、路径长度、lockfile、包管理器版本。
- 原生模块数量与 ABI 风险提示。
- Electron 缓存目录。
- npm registry、npmmirror、GitHub 的连通性。
- 签名证书、密码环境变量和工具是否齐全。

Doctor 默认在 `package.mjs` 开跑前执行，网络探测默认关闭以保持速度；需要完整网络检查时：

```bash
node scripts/doctor.mjs --project-root . --no-skip-network
```

## 错误分类与建议动作

`scripts/errors.mjs` 把常见失败映射为错误码：

- `NETWORK_DOWNLOAD_FAILED`
- `PATH_TOO_LONG`
- `SAFE_DELETE_BLOCKED`
- `RESOURCE_BUSY`
- `PERMISSION_DENIED`
- `MISSING_SCRIPT`
- `PACKAGE_MANAGER_ENTRY_REQUIRED`
- `SIGNING_REQUIRED`
- `NATIVE_MODULE_ABI_MISMATCH`
- `MISSING_TOOLCHAIN`
- `DISK_SPACE_LOW`
- `CACHE_CORRUPT`
- `VERSION_MISMATCH`
- `EXDEV_CROSS_DEVICE`

每个错误码都带置信度、证据和 `suggestedActions`。`safe=true` 表示可以自动执行；`safe=false` 表示需要用户确认。

## 工具链指纹与漂移检测

每次构建会记录：

- Git commit / tree / dirty 状态。
- Node、包管理器、构建器版本。
- 平台、架构、target、mode。
- lockfile 与配置文件哈希。
- 镜像来源。

与 `.source-to-app-reports/last-success.json` 比较后，会把变化写进 `<target>-fingerprint-diff.json`。例如“上次成功是 Node 22，这次是 Node 24”会作为警告显示，帮助 Agent 在构建前发现版本漂移。

## 诊断包

构建失败时自动生成：

- `<target>-failure.json`：结构化错误。
- `<target>-build.log`：脱敏后的日志尾部。
- `<target>-diagnostic.json`：Doctor、指纹、产物摘要、环境变量键名和错误分类。

也可以手动生成：

```bash
node scripts/diagnose.mjs --project-root . --log build.log --skip-network --json
```

诊断包不会记录环境变量值、令牌、密码或邮箱；日志中的常见凭据模式会被脱敏。

## 成功评分

`<target>-score.json` 给出 0–100 的证据完整度评分，扣分项包括 Doctor 阻塞、缺 manifest、冒烟失败、签名未验证、更新元数据无效、体积超限和工具链漂移。

它是**证据评分，不是成功率概率**。90 分以上表示可以进入交付评审，不等于业务功能一定正确。

## 独立输出目录，避免 Windows 文件锁

electron-builder 默认输出到 `<desktopDir>/.source-to-app-build/<target>-<timestamp>/`，不再反复覆盖 `dist/win-unpacked`。这样可以避免上次运行的程序、杀软或预览进程锁住 `app.asar`，导致下次构建报 `EBUSY`。

需要固定输出位置时，在配置里显式设置 `artifactDir` 或 `buildOutputDir`。

## 真实 Electron Fixture CI

`.github/workflows/fixtures.yml` 使用最小真实 Electron 项目，在 Windows、macOS、Linux 上执行：

1. `npm ci`
2. `source-to-app package.mjs`
3. 产物 manifest 校验
4. ASAR 内容检查
5. 体积报告
6. 确定性启动冒烟

Fixture 通过 `SMOKE_TEST=1` 触发自检并退出，不依赖图形界面。Linux fixture 仅在 CI 冒烟环境中设置 `ELECTRON_DISABLE_SANDBOX=1`，避免 runner 上的 SUID sandbox helper 权限差异；这不是生产应用的安全建议。
