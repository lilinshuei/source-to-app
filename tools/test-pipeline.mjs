import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { detectBuilder, detectPackageManager, loadConfig, normalizeTarget, tauriTarget, validateEnvName } from '../scripts/config.mjs'
import { createManifest, verifyManifest, writeManifest } from '../scripts/manifest.mjs'
import { buildSizeReport } from '../scripts/size-report.mjs'
import { runSmokeTest } from '../scripts/smoke-test.mjs'
import { generateSbom } from '../scripts/sbom.mjs'
import { generateProvenance } from '../scripts/provenance.mjs'
import { validateUpdateMetadata } from '../scripts/update-metadata.mjs'
import { createDeliveryPackage } from '../scripts/delivery-package.mjs'
import { signArtifact } from '../scripts/sign-artifact.mjs'
import { classifyFailure } from '../scripts/errors.mjs'
import { compareFingerprints } from '../scripts/fingerprint.mjs'
import { sanitizeText } from '../scripts/diagnose.mjs'
import { scoreBuild } from '../scripts/score.mjs'

const root = mkdtempSync(join(tmpdir(), 'source-to-app-test-'))
const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const desktop = join(root, 'apps', 'desktop')
mkdirSync(desktop, { recursive: true })
writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fixture', private: true, packageManager: 'pnpm@10.0.0' }, null, 2))
writeFileSync(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
writeFileSync(join(desktop, 'package.json'), JSON.stringify({ name: 'desktop', scripts: { package: 'echo package' }, devDependencies: { 'electron-builder': '^26.0.0' } }, null, 2))

try {
  assert.equal(detectPackageManager(root, desktop), 'pnpm')
  assert.equal(detectBuilder(desktop), 'electron-builder')
  assert.equal(normalizeTarget('mac-universal'), 'mac-universal')
  assert.equal(tauriTarget('mac-arm64'), 'aarch64-apple-darwin')
  assert.equal(tauriTarget('win-x64'), 'x86_64-pc-windows-msvc')
  assert.equal(classifyFailure('TypeError: fetch failed').code, 'NETWORK_DOWNLOAD_FAILED')
  assert.equal(classifyFailure('SAFE_DELETE_BULK_CONFIRM_REQUIRED').code, 'SAFE_DELETE_BLOCKED')
  assert.equal(classifyFailure('NODE_MODULE_VERSION mismatch').code, 'NATIVE_MODULE_ABI_MISMATCH')
  const sanitized = sanitizeText('token=sk-abcdefghijklmnopqrstuvwx email=a@example.com')
  assert.equal(sanitized.includes('token=[REDACTED]'), true)
  assert.equal(sanitized.includes('[REDACTED_EMAIL]'), true)
  const drift = compareFingerprints({ nodeVersion: 'v24.0.0', platform: 'win32', arch: 'x64' }, { nodeVersion: 'v22.0.0', platform: 'win32', arch: 'x64' })
  assert.equal(drift.summary.warnings, 1)
  assert.equal(scoreBuild({ manifest: { files: [{}] }, doctor: { summary: { blocks: 0, warnings: 0 } }, smokeResult: { ok: true } }).score, 100)
  assert.equal(scoreBuild({ manifest: { files: [{}] }, doctor: { summary: { blocks: 0, warnings: 0 } }, smokeResult: { ok: false } }).score < 100, true)
  assert.throws(() => validateEnvName('NODE_OPTIONS'))
  assert.throws(() => validateEnvName('BAD-NAME'))

  const config = loadConfig(['--project-root', root, '--desktop-dir', 'apps/desktop', '--no-smoke'])
  assert.equal(config.packageManager, 'pnpm')
  assert.equal(config.builder, 'electron-builder')
  assert.equal(config.smoke.enabled, false)

  const artifact = join(root, 'artifact')
  mkdirSync(join(artifact, 'resources'), { recursive: true })
  writeFileSync(join(artifact, 'App.exe'), 'fake-exe')
  writeFileSync(join(artifact, 'resources', 'model.bin'), 'model-data')
  writeFileSync(join(artifact, 'resources', 'copy.bin'), 'model-data')
  writeFileSync(join(artifact, 'README.txt'), 'hello')

  const size = buildSizeReport(artifact, { topN: 10 })
  assert.equal(size.fileCount, 4)
  assert.equal(size.duplicates.length, 1)
  assert.equal(size.duplicateBytes, Buffer.byteLength('model-data'))

  const manifest = createManifest(config, { artifactDir: artifact, sizeReport: size })
  const manifestPath = writeManifest(manifest, join(root, 'manifest.json'))
  const loaded = JSON.parse(readFileSync(manifestPath, 'utf8'))
  assert.equal(verifyManifest(artifact, loaded).ok, true)
  writeFileSync(join(artifact, 'README.txt'), 'tampered')
  assert.equal(verifyManifest(artifact, loaded).ok, false)

  const releaseArtifact = join(root, 'release-artifact')
  mkdirSync(releaseArtifact, { recursive: true })
  writeFileSync(join(releaseArtifact, 'App.exe'), 'release-exe')
  writeFileSync(join(releaseArtifact, 'latest.json'), JSON.stringify({ version: '1.0.0', files: [{ url: 'App.exe', sha512: 'x' }] }))
  const releaseManifest = createManifest(config, { artifactDir: releaseArtifact })

  const sbom = generateSbom({ ...config, packageManager: 'npm' }, { output: join(root, 'sbom.cdx.json') })
  assert.equal(sbom.bom.bomFormat, 'CycloneDX')
  assert.equal(existsSync(sbom.output), true)

  const provenance = generateProvenance(config, releaseManifest, { output: join(root, 'provenance.json') })
  assert.equal(provenance.statement.predicateType, 'https://slsa.dev/provenance/v0.2')

  const updates = validateUpdateMetadata(config, { artifactDir: releaseArtifact, output: join(root, 'updates.json') })
  assert.equal(updates.report.ok, true)

  const signing = signArtifact({ ...config, signing: { ...config.signing, enabled: true, dryRun: true } }, { artifactDir: releaseArtifact, dryRun: true, output: join(root, 'signature.json') })
  assert.equal(signing.report.dryRun, true)

  const delivery = createDeliveryPackage(config, { artifactDir: releaseArtifact, output: join(root, 'delivery') })
  assert.equal(existsSync(delivery.output), true)
  assert.equal(delivery.sha256.length, 64)

  const aliveScript = join(root, 'alive.cjs')
  writeFileSync(aliveScript, "setInterval(() => {}, 1000)\n")
  const alive = await runSmokeTest({
    artifact: root,
    executable: process.execPath,
    args: [aliveScript],
    timeoutMs: 500,
    expectExit: null,
    isolateProfile: true,
    env: {},
  })
  assert.equal(alive.ok, true)

  const exitScript = join(root, 'exit.cjs')
  writeFileSync(exitScript, 'process.exit(0)\n')
  const exited = await runSmokeTest({
    artifact: root,
    executable: process.execPath,
    args: [exitScript],
    timeoutMs: 2000,
    expectExit: 0,
    isolateProfile: false,
    env: {},
  })
  assert.equal(exited.ok, true)

  const integrationRoot = join(root, 'integration')
  const integrationDesktop = join(integrationRoot, 'apps', 'desktop')
  mkdirSync(integrationDesktop, { recursive: true })
  writeFileSync(join(integrationRoot, 'package.json'), JSON.stringify({ name: 'integration-fixture', private: true }, null, 2))
  writeFileSync(join(integrationDesktop, 'package.json'), JSON.stringify({
    name: 'integration-desktop',
    scripts: { package: 'node build.cjs' },
    devDependencies: { 'electron-builder': '^26.0.0' },
  }, null, 2))
  writeFileSync(join(integrationDesktop, 'build.cjs'), [
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const outputArg = process.argv.slice(2).find((arg) => arg.startsWith('--config.directories.output='));",
    "const out = outputArg ? outputArg.slice('--config.directories.output='.length) : 'dist';",
    "fs.mkdirSync(path.join(out, 'resources'), { recursive: true });",
    "fs.writeFileSync(path.join(out, 'App.exe'), 'fake-exe');",
    "fs.writeFileSync(path.join(out, 'resources', 'app.asar'), 'new-build-marker');",
    "fs.writeFileSync(path.join(out, 'latest.json'), JSON.stringify({ version: '1.0.0', files: [{ url: 'App.exe', sha512: 'x' }] }));",
  ].join('\n'))

  const packaged = spawnSync(process.execPath, [
    join(repoRoot, 'scripts', 'package.mjs'),
    '--project-root', integrationRoot,
    '--desktop-dir', 'apps/desktop',
    '--package-manager', 'npm',
    '--target', 'win-x64',
    '--no-smoke',
    '--sbom',
    '--provenance',
    '--updates',
    '--delivery',
    '--json',
  ], { cwd: integrationRoot, encoding: 'utf8', windowsHide: true, timeout: 120000 })
  assert.equal(packaged.status, 0, packaged.stdout + packaged.stderr)
  const buildResult = JSON.parse(packaged.stdout)
  assert.equal(buildResult.ok, true)
  assert.equal(buildResult.stage, 'complete')
  assert.equal(buildResult.score.score >= 65, true)
  const integrationManifest = join(integrationRoot, '.source-to-app-reports', 'win-x64-manifest.json')
  assert.equal(existsSync(integrationManifest), true)
  for (const name of ['win-x64-sbom.cdx.json', 'win-x64-provenance.json', 'win-x64-updates.json']) {
    assert.equal(existsSync(join(integrationRoot, '.source-to-app-reports', name)), true)
  }
  assert.equal(readdirSync(join(integrationRoot, '.source-to-app-reports')).some((name) => name.includes('-delivery-')), true)

  const verified = spawnSync(process.execPath, [
    join(repoRoot, 'scripts', 'verify-artifact.mjs'),
    '--artifact', buildResult.artifactDir,
    '--manifest', integrationManifest,
    '--expect-in-asar', 'new-build-marker',
    '--size-report',
    '--json',
  ], { cwd: integrationRoot, encoding: 'utf8', windowsHide: true, timeout: 120000 })
  assert.equal(verified.status, 0, verified.stdout + verified.stderr)
  assert.equal(JSON.parse(verified.stdout).ok, true)

  console.log('PIPELINE_TEST_OK')
} finally {
  rmSync(root, { recursive: true, force: true })
}
