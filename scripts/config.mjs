import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..')

const BLOCKED_ENV = new Set([
  'NODE_OPTIONS', 'NODE_PATH', 'PATH', 'PATHEXT', 'LD_PRELOAD', 'LD_LIBRARY_PATH',
  'DYLD_INSERT_LIBRARIES', 'DYLD_LIBRARY_PATH', 'PYTHONPATH', 'PYTHONHOME',
  'HOME', 'USERPROFILE', 'COMSPEC', 'SHELL', 'SYSTEMROOT', 'WINDIR',
])

const DEFAULTS = {
  packageManager: 'auto',
  builder: 'auto',
  script: 'package',
  mode: 'dir',
  targets: [],
  targetStyle: 'positional',
  buildOutputDir: '.source-to-app-build',
  unsigned: true,
  expectedFiles: [],
  expectInAsar: [],
  rollbackOnFailure: true,
  doctor: { enabled: true, skipNetwork: true },
  sbom: { enabled: false },
  signing: {
    enabled: false,
    windows: { tool: 'signtool', certificateFile: '', timestampUrl: 'http://timestamp.digicert.com' },
    macos: { identityEnv: 'APPLE_SIGNING_IDENTITY' },
  },
  provenance: { enabled: false },
  updates: { enabled: false, channel: 'latest' },
  delivery: { enabled: false, releaseNotes: '' },
  smoke: {
    enabled: true,
    executable: '',
    args: [],
    timeoutMs: 10000,
    expectAlive: true,
    expectExit: null,
    isolateProfile: true,
    env: {},
  },
  size: { topN: 20, warnMb: 500, maxMb: 2000 },
  env: {},
}

export function parseArgs(argv) {
  const out = { expect: [], expectInAsar: [], smokeEnv: [] }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const next = argv[index + 1]
    if (key === 'expect') {
      if (next && !next.startsWith('--')) { out.expect.push(next); index += 1 }
      else out.expect.push(true)
      continue
    }
    if (key === 'expect-in-asar') {
      if (next && !next.startsWith('--')) { out.expectInAsar.push(next); index += 1 }
      else out.expectInAsar.push(true)
      continue
    }
    if (key === 'smoke-env') {
      if (next && next.includes('=')) { out.smokeEnv.push(next); index += 1 }
      continue
    }
    if (next === undefined || next.startsWith('--')) {
      if (key.startsWith('no-')) out[key.slice(3)] = false
      else out[key] = true
      continue
    }
    out[key] = next
    index += 1
  }
  return out
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined }
}

function readPackageManagerField(pkg) {
  const value = typeof pkg?.packageManager === 'string' ? pkg.packageManager : ''
  if (value.startsWith('pnpm@')) return 'pnpm'
  if (value.startsWith('yarn@')) return 'yarn'
  if (value.startsWith('npm@')) return 'npm'
  return undefined
}

export function detectPackageManager(projectRoot, desktopDir) {
  const rootPkg = readJson(join(projectRoot, 'package.json')) || {}
  const desktopPkg = readJson(join(desktopDir, 'package.json')) || {}
  const declared = readPackageManagerField(rootPkg) || readPackageManagerField(desktopPkg)
  if (declared) return declared
  if (existsSync(join(projectRoot, 'pnpm-lock.yaml')) || existsSync(join(desktopDir, 'pnpm-lock.yaml'))) return 'pnpm'
  if (existsSync(join(projectRoot, 'yarn.lock')) || existsSync(join(desktopDir, 'yarn.lock'))) return 'yarn'
  return 'npm'
}

export function detectBuilder(desktopDir) {
  if (existsSync(join(desktopDir, 'src-tauri'))) return 'tauri'
  const pkg = readJson(join(desktopDir, 'package.json')) || {}
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }
  if (deps['@electron-forge/cli'] || existsSync(join(desktopDir, 'forge.config.js')) || existsSync(join(desktopDir, 'forge.config.ts'))) return 'electron-forge'
  if (deps['electron-builder'] || pkg.build) return 'electron-builder'
  return 'generic'
}

export function platformToken() {
  if (process.platform === 'win32') return 'win'
  if (process.platform === 'darwin') return 'mac'
  return 'linux'
}

export function defaultTarget() {
  return `${platformToken()}-${process.arch === 'arm64' ? 'arm64' : 'x64'}`
}

export function normalizeTarget(value) {
  if (typeof value !== 'string' || value.trim() === '') return defaultTarget()
  const raw = value.trim().toLowerCase()
  const aliases = {
    win: 'win-x64', windows: 'win-x64', 'win-x64': 'win-x64', 'win-arm64': 'win-arm64',
    mac: `mac-${process.arch === 'arm64' ? 'arm64' : 'x64'}`, darwin: `mac-${process.arch === 'arm64' ? 'arm64' : 'x64'}`,
    'mac-x64': 'mac-x64', 'mac-arm64': 'mac-arm64', 'mac-universal': 'mac-universal',
    linux: 'linux-x64', 'linux-x64': 'linux-x64', 'linux-arm64': 'linux-arm64',
  }
  return aliases[raw] || raw
}

export function tauriTarget(target) {
  const map = {
    'win-x64': 'x86_64-pc-windows-msvc',
    'win-arm64': 'aarch64-pc-windows-msvc',
    'mac-x64': 'x86_64-apple-darwin',
    'mac-arm64': 'aarch64-apple-darwin',
    'mac-universal': 'universal-apple-darwin',
    'linux-x64': 'x86_64-unknown-linux-gnu',
    'linux-arm64': 'aarch64-unknown-linux-gnu',
  }
  return map[target] || target
}

export function validateEnvName(name) {
  if (typeof name !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name)) {
    throw new Error(`非法环境变量名：${String(name)}`)
  }
  if (BLOCKED_ENV.has(name.toUpperCase())) {
    throw new Error(`环境变量 ${name} 属于执行环境关键变量，不允许通过构建参数覆盖`)
  }
  return name
}

function firstExisting(paths) {
  return paths.find((candidate) => existsSync(candidate))
}

function containsExecutable(dir, platform) {
  let entries = []
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return false }
  if (platform === 'win') return entries.some((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.exe'))
  if (platform === 'mac') return entries.some((entry) => entry.isDirectory() && entry.name.endsWith('.app'))
  return entries.some((entry) => entry.isFile() && (entry.name.endsWith('.AppImage') || !entry.name.includes('.')))
}

export function findPackagedRoot(base, target) {
  if (!existsSync(base)) return base
  const platform = target.split('-')[0]
  const nested = [
    join(base, 'win-unpacked'),
    join(base, 'linux-unpacked'),
    join(base, 'linux-arm64-unpacked'),
    join(base, 'mac'),
    join(base, 'mac-arm64'),
  ]
  for (const candidate of nested) {
    if (existsSync(candidate) && containsExecutable(candidate, platform)) return candidate
  }
  let entries = []
  try { entries = readdirSync(base, { withFileTypes: true }) } catch { return base }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const candidate = join(base, entry.name)
    if (containsExecutable(candidate, platform)) return candidate
  }
  return base
}

export function detectArtifactDir({ desktopDir, builder, target }) {
  if (builder === 'tauri') return findPackagedRoot(join(desktopDir, 'src-tauri', 'target', 'release', 'bundle'), target)
  if (builder === 'electron-forge') return findPackagedRoot(join(desktopDir, 'out'), target)
  return findPackagedRoot(join(desktopDir, 'dist'), target)
}

function findConfigFile(projectRoot, desktopDir) {
  return firstExisting([
    join(projectRoot, '.source-to-app.json'),
    join(desktopDir, '.source-to-app.json'),
    join(projectRoot, 'source-to-app.config.json'),
  ])
}

function asStringArray(value) {
  if (Array.isArray(value)) return value.filter((item) => typeof item === 'string')
  if (typeof value === 'string' && value.trim()) return [value]
  return []
}

export function loadConfig(argv = [], options = {}) {
  const args = parseArgs(argv)
  const projectRoot = resolve(options.projectRoot || (typeof args['project-root'] === 'string' ? args['project-root'] : process.cwd()))
  const desktopDir = resolve(projectRoot, options.desktopDir || (typeof args['desktop-dir'] === 'string' ? args['desktop-dir'] : 'apps/desktop'))
  const configFile = findConfigFile(projectRoot, desktopDir)
  const fileConfig = configFile ? (readJson(configFile) || {}) : {}

  const packageManager = fileConfig.packageManager && fileConfig.packageManager !== 'auto'
    ? fileConfig.packageManager
    : detectPackageManager(projectRoot, desktopDir)
  const builder = fileConfig.builder && fileConfig.builder !== 'auto'
    ? fileConfig.builder
    : detectBuilder(desktopDir)
  const targets = asStringArray(fileConfig.targets)
  const target = normalizeTarget(
    typeof args.target === 'string' ? args.target
      : typeof args.arch === 'string' ? `${platformToken()}-${args.arch}`
        : fileConfig.target || targets[0],
  )

  const buildRootVar = typeof args['build-root-var'] === 'string'
    ? args['build-root-var']
    : fileConfig.buildRoot?.envVar
  const buildRootPath = typeof args['build-root-path'] === 'string'
    ? resolve(args['build-root-path'])
    : fileConfig.buildRoot?.path ? resolve(fileConfig.buildRoot.path) : undefined
  if (buildRootVar) validateEnvName(buildRootVar)
  if (Boolean(buildRootVar) !== Boolean(buildRootPath)) {
    throw new Error('--build-root-var 与 --build-root-path 必须同时提供')
  }

  const artifactDir = typeof args.artifact === 'string'
    ? resolve(args.artifact)
    : fileConfig.artifactDir
      ? resolve(projectRoot, fileConfig.artifactDir)
      : detectArtifactDir({ desktopDir, builder, target })

  const smokeEnv = { ...(fileConfig.smoke?.env || {}) }
  for (const pair of args.smokeEnv || []) {
    const index = pair.indexOf('=')
    if (index > 0) smokeEnv[pair.slice(0, index)] = pair.slice(index + 1)
  }
  for (const name of Object.keys(smokeEnv)) validateEnvName(name)

  const env = { ...(fileConfig.env || {}) }
  for (const name of Object.keys(env)) validateEnvName(name)

  const config = {
    ...DEFAULTS,
    ...fileConfig,
    projectRoot,
    desktopDir,
    configFile,
    packageManager: typeof args['package-manager'] === 'string' ? args['package-manager'] : packageManager,
    builder: typeof args.builder === 'string' ? args.builder : builder,
    script: typeof args.script === 'string' ? args.script : (fileConfig.script || DEFAULTS.script),
    mode: typeof args.mode === 'string' ? args.mode : (fileConfig.mode || DEFAULTS.mode),
    targetStyle: typeof args['target-style'] === 'string' ? args['target-style'] : (fileConfig.targetStyle || DEFAULTS.targetStyle),
    buildOutputDir: typeof args['build-output-dir'] === 'string' ? resolve(projectRoot, args['build-output-dir']) : (fileConfig.buildOutputDir ? resolve(projectRoot, fileConfig.buildOutputDir) : resolve(projectRoot, DEFAULTS.buildOutputDir)),
    target,
    targets: targets.length ? targets.map(normalizeTarget) : [target],
    unsigned: typeof args.unsigned === 'boolean' ? args.unsigned : (fileConfig.unsigned ?? DEFAULTS.unsigned),
    buildRootVar,
    buildRootPath,
    parkDir: typeof args['park-dir'] === 'string'
      ? resolve(args['park-dir'])
      : fileConfig.parkDir ? resolve(projectRoot, fileConfig.parkDir) : join(projectRoot, '.packaging-parked'),
    artifactDir,
    artifactDirSource: args.artifact || fileConfig.artifactDir ? 'explicit' : 'auto',
    expectedFiles: [...asStringArray(fileConfig.expectedFiles), ...(args.expect || []).filter((item) => typeof item === 'string')],
    expectInAsar: [...asStringArray(fileConfig.expectInAsar), ...(args.expectInAsar || []).filter((item) => typeof item === 'string')],
    rollbackOnFailure: typeof args['rollback-on-failure'] === 'boolean'
      ? args['rollback-on-failure']
      : (fileConfig.rollbackOnFailure ?? DEFAULTS.rollbackOnFailure),
    doctor: {
      ...DEFAULTS.doctor,
      ...(fileConfig.doctor || {}),
      enabled: typeof args.doctor === 'boolean' ? args.doctor : (fileConfig.doctor?.enabled ?? DEFAULTS.doctor.enabled),
      skipNetwork: typeof args['skip-network'] === 'boolean' ? args['skip-network'] : (fileConfig.doctor?.skipNetwork ?? DEFAULTS.doctor.skipNetwork),
    },
    sbom: {
      ...DEFAULTS.sbom,
      ...(fileConfig.sbom || {}),
      enabled: typeof args.sbom === 'boolean' ? args.sbom : (fileConfig.sbom?.enabled ?? DEFAULTS.sbom.enabled),
    },
    signing: {
      ...DEFAULTS.signing,
      ...(fileConfig.signing || {}),
      windows: { ...DEFAULTS.signing.windows, ...(fileConfig.signing?.windows || {}) },
      macos: { ...DEFAULTS.signing.macos, ...(fileConfig.signing?.macos || {}) },
      enabled: typeof args.sign === 'boolean' ? args.sign : (fileConfig.signing?.enabled ?? DEFAULTS.signing.enabled),
      dryRun: Boolean(args['dry-run-sign']),
    },
    provenance: {
      ...DEFAULTS.provenance,
      ...(fileConfig.provenance || {}),
      enabled: typeof args.provenance === 'boolean' ? args.provenance : (fileConfig.provenance?.enabled ?? DEFAULTS.provenance.enabled),
    },
    updates: {
      ...DEFAULTS.updates,
      ...(fileConfig.updates || {}),
      enabled: typeof args.updates === 'boolean' ? args.updates : (fileConfig.updates?.enabled ?? DEFAULTS.updates.enabled),
    },
    delivery: {
      ...DEFAULTS.delivery,
      ...(fileConfig.delivery || {}),
      enabled: typeof args.delivery === 'boolean' ? args.delivery : (fileConfig.delivery?.enabled ?? DEFAULTS.delivery.enabled),
    },
    smoke: {
      ...DEFAULTS.smoke,
      ...(fileConfig.smoke || {}),
      enabled: typeof args.smoke === 'boolean' ? args.smoke : (fileConfig.smoke?.enabled ?? DEFAULTS.smoke.enabled),
      executable: typeof args.executable === 'string' ? args.executable : (fileConfig.smoke?.executable || DEFAULTS.smoke.executable),
      args: Array.isArray(fileConfig.smoke?.args) ? fileConfig.smoke.args : DEFAULTS.smoke.args,
      timeoutMs: Number(typeof args['timeout-ms'] === 'string' ? args['timeout-ms'] : (fileConfig.smoke?.timeoutMs || DEFAULTS.smoke.timeoutMs)),
      expectAlive: fileConfig.smoke?.expectAlive ?? DEFAULTS.smoke.expectAlive,
      expectExit: fileConfig.smoke?.expectExit ?? DEFAULTS.smoke.expectExit,
      isolateProfile: fileConfig.smoke?.isolateProfile ?? DEFAULTS.smoke.isolateProfile,
      env: smokeEnv,
    },
    size: { ...DEFAULTS.size, ...(fileConfig.size || {}) },
    env,
    args,
  }

  if (!['npm', 'pnpm', 'yarn'].includes(config.packageManager)) {
    throw new Error(`不支持的包管理器：${config.packageManager}`)
  }
  if (!['dir', 'installer'].includes(config.mode)) {
    throw new Error(`不支持的打包模式：${config.mode}`)
  }
  if (!/^[\w:.-]+$/u.test(config.script)) {
    throw new Error(`打包脚本名含非法字符：${config.script}`)
  }
  if (!isAbsolute(config.artifactDir)) {
    throw new Error('artifactDir 必须解析为绝对路径')
  }
  return config
}

export function packageManagerCommand(packageManager) {
  if (packageManager === 'npm') {
    const cli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    return existsSync(cli) ? { command: process.execPath, prefix: [cli] } : { command: 'npm', prefix: [] }
  }
  if (packageManager === 'pnpm') {
    const cli = join(dirname(process.execPath), 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
    return existsSync(cli) ? { command: process.execPath, prefix: [cli] } : { command: process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', prefix: [] }
  }
  return { command: process.platform === 'win32' ? 'yarn.cmd' : 'yarn', prefix: [] }
}

export function repoRoot() {
  return REPO_ROOT
}
