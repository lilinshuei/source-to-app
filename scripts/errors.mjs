const RULES = [
  {
    code: 'NETWORK_DOWNLOAD_FAILED',
    severity: 'transient',
    confidence: 0.94,
    pattern: /fetch failed|ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN|TLS handshake timeout|download.*timeout/iu,
    reason: 'Dependency or runtime download failed.',
    actions: [
      { id: 'retry-network', safe: true, description: 'Retry the same build once with backoff.' },
      { id: 'switch-mirror', safe: true, description: 'Switch Electron/npm to a reachable regional mirror for this build only.' },
      { id: 'check-proxy', safe: false, description: 'Inspect proxy, DNS and TLS settings before retrying.' },
    ],
  },
  {
    code: 'PATH_TOO_LONG',
    severity: 'deterministic',
    confidence: 0.97,
    pattern: /文件名或扩展名太长|path too long|ENAMETOOLONG|260.*char/iu,
    reason: 'Windows path length limit was exceeded.',
    actions: [
      { id: 'short-build-root', safe: true, description: 'Create a short junction and point the build root at it.' },
      { id: 'move-project', safe: false, description: 'Move the project to a shorter path if the build cannot be redirected.' },
    ],
  },
  {
    code: 'SAFE_DELETE_BLOCKED',
    severity: 'policy',
    confidence: 0.98,
    pattern: /SAFE_DELETE_BULK_CONFIRM_REQUIRED|SAFE_DELETE_FAIL_CLOSED|safe-delete/iu,
    reason: 'Build cleanup was blocked by a host deletion policy.',
    actions: [
      { id: 'park-build-dirs', safe: true, description: 'Park build output directories and retry.' },
      { id: 'scoped-policy-override', safe: false, description: 'Temporarily override the policy only inside the build subprocess, after user approval.' },
    ],
  },
  {
    code: 'RESOURCE_BUSY',
    severity: 'recoverable',
    confidence: 0.95,
    pattern: /EBUSY|resource busy or locked|ETXTBSY/iu,
    reason: 'A build output file is locked by another process.',
    actions: [
      { id: 'close-artifact', safe: true, description: 'Close the running app, previews and scanners that may lock the artifact.' },
      { id: 'park-output', safe: true, description: 'Park the output directory and retry the build.' },
      { id: 'retry-once', safe: true, description: 'Retry once after the lock is released.' },
    ],
  },
  {
    code: 'PERMISSION_DENIED',
    severity: 'deterministic',
    confidence: 0.9,
    pattern: /EACCES|EPERM|Access is denied|权限不足/iu,
    reason: 'A file or directory is not accessible by the current process.',
    actions: [
      { id: 'close-file-locks', safe: true, description: 'Close editors, previews and scanners that may lock the artifact.' },
      { id: 'check-acl', safe: false, description: 'Inspect directory ACLs and ownership before changing permissions.' },
    ],
  },
  {
    code: 'MISSING_SCRIPT',
    severity: 'deterministic',
    confidence: 0.99,
    pattern: /ERR_PNPM_NO_SCRIPT|Missing script|npm ERR! missing script/iu,
    reason: 'The requested package script does not exist.',
    actions: [
      { id: 'list-scripts', safe: true, description: 'Read package.json scripts and select the real packaging script.' },
      { id: 'set-script-flag', safe: true, description: 'Rerun with --script <existing-name>.' },
    ],
  },
  {
    code: 'PACKAGE_MANAGER_ENTRY_REQUIRED',
    severity: 'deterministic',
    confidence: 0.96,
    pattern: /invoke this script through a pnpm|请通过 pnpm|through a package manager/iu,
    reason: 'The build script must be invoked through its package manager.',
    actions: [
      { id: 'use-package-manager', safe: true, description: 'Run pnpm/npm/yarn run <script> instead of invoking the underlying tool directly.' },
    ],
  },
  {
    code: 'SIGNING_REQUIRED',
    severity: 'configuration',
    confidence: 0.93,
    pattern: /certificate|XXX_CER_FILE|notariz|signing[^\n]*(?:required|failed|error)|skipping[^\n]*sign/iu,
    reason: 'The selected build variant expects signing credentials.',
    actions: [
      { id: 'unsigned-build', safe: true, description: 'Use --unsigned for an unsigned test build.' },
      { id: 'provide-signing', safe: false, description: 'Provide a valid certificate and credentials through environment variables or CI secrets.' },
    ],
  },
  {
    code: 'NATIVE_MODULE_ABI_MISMATCH',
    severity: 'deterministic',
    confidence: 0.91,
    pattern: /NODE_MODULE_VERSION|was compiled against a different Node\.js version|ABI mismatch|electron-rebuild/iu,
    reason: 'A native module was built for a different Node/Electron ABI.',
    actions: [
      { id: 'rebuild-native', safe: true, description: 'Rebuild native modules for the target Electron version.' },
      { id: 'clean-reinstall', safe: false, description: 'Remove node_modules and reinstall from the lockfile if rebuild fails.' },
    ],
  },
  {
    code: 'MISSING_TOOLCHAIN',
    severity: 'deterministic',
    confidence: 0.88,
    pattern: /msbuild|Visual Studio|rustc|cargo|tauri-cli|WebView2|cmake|python.*not found|command not found/iu,
    reason: 'A required build tool is missing or not on PATH.',
    actions: [
      { id: 'run-doctor', safe: true, description: 'Run scripts/doctor.mjs to identify the missing toolchain component.' },
      { id: 'install-toolchain', safe: false, description: 'Install the missing toolchain component after user approval.' },
    ],
  },
  {
    code: 'DISK_SPACE_LOW',
    severity: 'deterministic',
    confidence: 0.95,
    pattern: /ENOSPC|no space left|磁盘空间不足/iu,
    reason: 'The build volume is out of space.',
    actions: [
      { id: 'check-disk', safe: true, description: 'Check free space and the size of build caches.' },
      { id: 'clean-specific-cache', safe: false, description: 'Clean only a identified stale build cache after user approval.' },
    ],
  },
  {
    code: 'CACHE_CORRUPT',
    severity: 'recoverable',
    confidence: 0.86,
    pattern: /integrity check failed|corrupted|cache.*invalid|sha512.*mismatch|checksum.*mismatch/iu,
    reason: 'A downloaded or cached artifact failed integrity validation.',
    actions: [
      { id: 'clear-specific-cache', safe: true, description: 'Remove only the corrupted cache entry and retry the download.' },
      { id: 'verify-source', safe: false, description: 'Verify the upstream checksum before retrying.' },
    ],
  },
  {
    code: 'VERSION_MISMATCH',
    severity: 'configuration',
    confidence: 0.84,
    pattern: /engine.*incompatible|unsupported engine|requires Node|EBADENGINE|version mismatch/iu,
    reason: 'The active toolchain version is incompatible with the project.',
    actions: [
      { id: 'compare-fingerprint', safe: true, description: 'Compare the current fingerprint with the last successful build.' },
      { id: 'pin-version', safe: false, description: 'Pin the project to the known-good Node/package-manager/builder version.' },
    ],
  },
  {
    code: 'EXDEV_CROSS_DEVICE',
    severity: 'deterministic',
    confidence: 0.99,
    pattern: /EXDEV|cross-device link/iu,
    reason: 'A rename was attempted across volumes.',
    actions: [
      { id: 'same-volume-park', safe: true, description: 'Set --park-dir to a directory on the same volume as the project.' },
    ],
  },
]

export function classifyFailure(text, context = {}) {
  const source = String(text || '')
  for (const rule of RULES) {
    const match = rule.pattern.exec(source)
    if (!match) continue
    return {
      schema: 'source-to-app/failure/v1',
      code: rule.code,
      severity: rule.severity,
      confidence: rule.confidence,
      reason: rule.reason,
      evidence: [match[0].slice(0, 200)],
      context,
      suggestedActions: rule.actions,
    }
  }
  return {
    schema: 'source-to-app/failure/v1',
    code: 'UNKNOWN_BUILD_FAILURE',
    severity: 'unknown',
    confidence: 0.2,
    reason: 'The failure did not match a known packaging pattern.',
    evidence: [],
    context,
    suggestedActions: [
      { id: 'collect-diagnostics', safe: true, description: 'Run scripts/diagnose.mjs and inspect the sanitized diagnostic bundle.' },
      { id: 'inspect-first-error', safe: true, description: 'Find the first error in the original build log instead of the final stack trace.' },
    ],
  }
}

export function formatFailure(failure) {
  return [
    `${failure.code} (confidence ${failure.confidence})`,
    `原因：${failure.reason}`,
    ...failure.suggestedActions.map((action, index) => `  ${index + 1}. [${action.safe ? 'safe' : 'confirm'}] ${action.id}: ${action.description}`),
  ].join('\n')
}
