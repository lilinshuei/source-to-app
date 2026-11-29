import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadConfig, packageManagerCommand, parseArgs } from './config.mjs'

function git(projectRoot, args) {
  try {
    return execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim()
  } catch {
    return undefined
  }
}

function sha256File(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function packageManagerVersion(packageManager) {
  try {
    const { command, prefix } = packageManagerCommand(packageManager)
    return execFileSync(command, [...prefix, '--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim()
  } catch {
    return undefined
  }
}

export function collectFingerprint(config) {
  const desktopPkg = (() => {
    try { return JSON.parse(readFileSync(join(config.desktopDir, 'package.json'), 'utf8')) } catch { return {} }
  })()
  const deps = { ...(desktopPkg.dependencies || {}), ...(desktopPkg.devDependencies || {}) }
  const lockfiles = []
  for (const root of [config.projectRoot, config.desktopDir]) {
    for (const name of ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb']) {
      const file = join(root, name)
      if (existsSync(file)) lockfiles.push({ path: relative(config.projectRoot, file).replaceAll('\\', '/'), sha256: sha256File(file) })
    }
  }
  const configHash = config.configFile ? sha256File(config.configFile) : undefined
  return {
    schema: 'source-to-app/fingerprint/v1',
    capturedAt: new Date().toISOString(),
    gitCommit: git(config.projectRoot, ['rev-parse', 'HEAD']),
    gitTree: git(config.projectRoot, ['rev-parse', 'HEAD^{tree}']),
    gitDirty: git(config.projectRoot, ['status', '--porcelain']) || '',
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    packageManager: config.packageManager,
    packageManagerVersion: packageManagerVersion(config.packageManager),
    builder: config.builder,
    builderVersion: config.builder === 'tauri' ? deps['@tauri-apps/cli'] : config.builder === 'electron-forge' ? deps['@electron-forge/cli'] : deps['electron-builder'],
    target: config.target,
    mode: config.mode,
    lockfiles,
    configHash,
    mirrors: {
      electron: process.env.ELECTRON_MIRROR || config.env.ELECTRON_MIRROR || null,
      npm: process.env.npm_config_registry || config.env.npm_config_registry || null,
    },
  }
}

export function compareFingerprints(current, previous) {
  if (!previous) return { schema: 'source-to-app/fingerprint-diff/v1', hasBaseline: false, changes: [], summary: { blocking: 0, warnings: 0 } }
  const fields = [
    ['gitCommit', 'warning'], ['gitTree', 'warning'], ['gitDirty', 'info'],
    ['nodeVersion', 'warning'], ['platform', 'blocking'], ['arch', 'blocking'],
    ['packageManager', 'warning'], ['packageManagerVersion', 'warning'],
    ['builder', 'warning'], ['builderVersion', 'warning'], ['target', 'info'], ['mode', 'info'],
    ['configHash', 'warning'],
  ]
  const changes = []
  for (const [field, severity] of fields) {
    if (JSON.stringify(current[field]) !== JSON.stringify(previous[field])) {
      changes.push({ field, severity, previous: previous[field], current: current[field] })
    }
  }
  const oldLocks = JSON.stringify(previous.lockfiles || [])
  const newLocks = JSON.stringify(current.lockfiles || [])
  if (oldLocks !== newLocks) changes.push({ field: 'lockfiles', severity: 'warning', previous: previous.lockfiles, current: current.lockfiles })
  return {
    schema: 'source-to-app/fingerprint-diff/v1',
    hasBaseline: true,
    changes,
    summary: {
      blocking: changes.filter((item) => item.severity === 'blocking').length,
      warnings: changes.filter((item) => item.severity === 'warning').length,
    },
  }
}

export function saveFingerprint(fingerprint, file) {
  const output = resolve(file)
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, `${JSON.stringify(fingerprint, null, 2)}\n`)
  return output
}

export function loadFingerprint(file) {
  if (!existsSync(file)) return undefined
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const config = loadConfig(process.argv.slice(2))
  const current = collectFingerprint(config)
  const baselineFile = resolve(args.baseline || join(config.projectRoot, '.source-to-app-reports', 'last-success.json'))
  const previous = loadFingerprint(baselineFile)
  const diff = compareFingerprints(current, previous)
  if (args.save) saveFingerprint(current, baselineFile)
  if (args.json) console.log(JSON.stringify({ current, baselineFile, diff }, null, 2))
  else {
    console.log(JSON.stringify({ current, baselineFile, diff }, null, 2))
  }
  return diff.summary.blocking > 0 ? 1 : 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main()
}
