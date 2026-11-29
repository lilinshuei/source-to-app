# Changelog

## 2.1.0 — 2026-11-29

### Added

- 结构化错误分类：错误码、置信度、证据与安全/需确认的建议动作。
- 深度 Doctor：工具链、锁文件、磁盘、路径、原生模块、缓存、网络与签名检查。
- 工具链指纹与 last-success 漂移检测。
- 脱敏诊断包：日志尾部、Doctor、指纹、产物摘要与环境变量键名。
- 证据型成功评分：0–100 分，明确标注不是成功率概率。
- `preflight / doctor / package / verify / smoke` 支持 `--json`。
- electron-builder 独立输出目录 `.source-to-app-build/<target>-<timestamp>/`，减少旧产物文件锁。
- 最小真实 Electron fixture 与 Windows/macOS/Linux CI 矩阵。
- `references/reliability.md` 可靠性指南。

### Fixed

- electron-builder / Forge 不再收到不支持的 `--unsigned` 参数；该参数只用于 generic 脚本。
- 构建后重新识别 `win-unpacked` / `.app` / Linux 可执行目录，避免在父目录做冒烟。
- `EBUSY` / 文件锁被归类为 `RESOURCE_BUSY`，给出关闭占用、暂存输出、重试建议。
- 签名错误分类不再把帮助文本中的普通 “signing” 字样误判为证书失败。

### Verification

- 真实 Electron 45.5.0 + electron-builder 26.18.0 在 Windows 本地完成构建、启动冒烟、manifest 校验和体积报告。
- 成功评分 96/100；产物 72 个文件，manifest 逐文件 SHA-256 校验通过。

## 2.0.0 — 2026-11-29

### Added

- 配置文件与项目自适应：自动识别 npm / pnpm / yarn、electron-builder / Electron Forge / Tauri / generic。
- 构建证据清单：Git commit、lockfile 哈希、工具版本、目标平台、逐文件 SHA-256、冒烟与签名状态。
- 体积报告：顶层目录、扩展名、最大文件、重复文件与可回收空间。
- 启动冒烟：隔离临时配置目录，检查进程存活/退出码并采集日志。
- 多平台目标：win-x64 / win-arm64 / mac-x64 / mac-arm64 / mac-universal / linux-x64 / linux-arm64。
- Tauri target triple 映射与 CI 矩阵指南。
- CycloneDX SBOM、SLSA 风格 provenance、Windows/macOS 签名钩子与 dry-run。
- electron-updater / Tauri 更新元数据校验。
- 客户交付包：产物、证据、SBOM、provenance、签名报告、更新元数据与 SHA256SUMS。
- 环境变量白名单、junction 目标校验、暂存清单与失败自动回滚。
- 端到端管线测试 `tools/test-pipeline.mjs`。

### Changed

- README 英文优先，中文完整保留；npm 包同时包含双语 README。
- `package.mjs` 从单一 Windows/pnpm 包装器升级为可配置发布管线。
- `verify-artifact.mjs` 支持 manifest 哈希校验、体积报告与 JSON 输出。

### Security

- 禁止通过构建参数覆盖 `NODE_OPTIONS`、`PATH`、`HOME` 等执行环境关键变量。
- 签名证书与密码只从环境变量或 CI Secret 读取，不进入配置、日志或 manifest。
- 默认不上传、不发布任何产物；所有外发动作仍由用户显式触发。

### Limitations

- 签名、公证和完整 macOS 构建必须在对应平台 runner 上验证。
- 冒烟测试不是完整功能测试。
- 跨平台构建能力取决于项目工具链与 runner，不保证本机交叉编译。

## 1.0.0 — 2026-11-10

- 首次独立发布 `source-to-app`。
- 仓库根目录即 Skill 本体，支持 DSH 插件安装与手动复制。
- 完成隐私脱敏：移除个人姓名、本机路径、其他项目引用与网络加固内容。
- 附带仓库自检、插件适配层冒烟测试与 GitHub Actions。
