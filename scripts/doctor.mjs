import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statfsSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadConfig, packageManagerCommand, parseArgs } from './config.mjs'

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: options.timeout || 10000,
    maxBuffer: 4 * 1024 * 1024,
    ...options,
  })
  return { ok: result.status === 0, status: result.status, stdout: (result.stdout || '').trim(), stderr: (result.stderr || '').trim(), error: result.error?.message }
}

function commandExists(command) {
  if (process.platform === 'win32') return run('where.exe', [command]).ok
  return run('sh', ['-c', `command -v ${command} >/dev/null 2>&1`]).ok
}

function toolVersion(command, args) {
  const result = run(command, args)
  return result.ok ? result.stdout.split(/\r?\n/)[0].slice(0, 120) : undefined
}

function diskInfo(root) {
  try {
    const stat = statfsSync(root)
    return { totalBytes: Number(stat.blocks) * Number(stat.bsize), freeBytes: Number(stat.bfree) * Number(stat.bsize) }
  } catch {
    return undefined
  }
}

function cacheDirs() {
  const dirs = []
  if (process.platform === 'win32') {
    if (process.env.LOCALAPPDATA) dirs.push(join(process.env.LOCALAPPDATA, 'electron', 'Cache'))
    if (process.env.USERPROFILE) dirs.push(join(process.env.USERPROFILE, '.cache', 'electron'))
  } else if (process.platform === 'darwin') {
    dirs.push(join(homedir(), 'Library', 'Caches', 'electron'))
  } else {
    dirs.push(join(homedir(), '.cache', 'electron'))
  }
  return dirs.filter((dir) => existsSync(dir))
}

function nativeModules(desktopDir) {
  const root = join(desktopDir, 'node_modules')
  if (!existsSync(root)) return []
  const found = []
  const stack = [root]
  while (stack.length > 0 && found.length < 200) {
    const current = stack.pop()
    let entries
    try { entries = readdirSync(current, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (entry.name === '.bin') continue
      const full = join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.name.endsWith('.node')) found.push(full)
      if (found.length >= 200) break
    }
  }
  return found
}

async function probe(url) {
  const started = Date.now()
  try {
    const response = await fetch(url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'source-to-app-doctor' } })
    return { url, ok: response.status < 500, status: response.status, latencyMs: Date.now() - started }
  } catch (error) {
    return { url, ok: false, status: undefined, latencyMs: Date.now() - started, error: error.name || 'NETWORK_ERROR' }
  }
}

export async function runDoctor(config, options = {}) {
  const checks = []
  const check = (id, status, title, detail = '', evidence = [], fix = '') => checks.push({ id, status, title, detail, evidence, fix })

  const requiredTools = ['node']
  if (config.packageManager === 'pnpm') requiredTools.push('pnpm')
  if (config.packageManager === 'npm') requiredTools.push('npm')
  if (config.packageManager === 'yarn') requiredTools.push('yarn')
  if (config.builder === 'tauri') requiredTools.push('rustc', 'cargo', 'tauri')

  for (const tool of requiredTools) {
    const present = tool === 'node' ? Boolean(process.execPath) : commandExists(tool)
    check(`tool:${tool}`, present ? 'ok' : 'block', `${tool} ${present ? 'available' : 'missing'}`, present ? '' : 'Required by the selected project configuration', [], present ? '' : `Install ${tool} and ensure it is on PATH.`)
  }

  const optionalTools = ['git', 'python', 'cmake', 'msbuild', 'signtool', '7z', 'codesign', 'notarytool']
  for (const tool of optionalTools) {
    if (!commandExists(tool)) continue
    const args = tool === 'python' ? ['--version'] : tool === '7z' ? ['i'] : ['--version']
    const version = toolVersion(tool, args)
    check(`tool:${tool}`, 'ok', `${tool} ${version || 'available'}`)
  }

  if (config.builder === 'tauri') {
    check('tauri:rust', commandExists('rustc') && commandExists('cargo') ? 'ok' : 'block', 'Tauri Rust toolchain', '', [], 'Install rustup and the stable Rust toolchain.')
    check('tauri:cli', commandExists('tauri') ? 'ok' : 'warn', 'Tauri CLI', commandExists('tauri') ? '' : 'The project may provide it through npm/pnpm.', [], 'Use pnpm/npm exec tauri or add @tauri-apps/cli.')
  }

  if (config.builder !== 'tauri') {
    const native = nativeModules(config.desktopDir)
    check('native:modules', native.length === 0 ? 'ok' : 'warn', `Native modules found: ${native.length}`, native.slice(0, 5).join('\n'), native.slice(0, 5), native.length ? 'Rebuild native modules for the target Electron ABI before packaging.' : '')
  }

  const disk = diskInfo(config.projectRoot)
  if (disk) {
    const freeGb = disk.freeBytes / 1024 ** 3
    check('disk:free', freeGb < 5 ? 'block' : freeGb < 15 ? 'warn' : 'ok', `Free disk space: ${freeGb.toFixed(1)} GB`, `${disk.freeBytes} bytes free`, [], freeGb < 15 ? 'Free at least 15 GB before a full desktop build.' : '')
  } else {
    check('disk:free', 'warn', 'Cannot read free disk space', '', [], 'Check the build volume manually.')
  }

  for (const [label, path] of [['projectRoot', config.projectRoot], ['desktopDir', config.desktopDir], ['artifactDir', config.artifactDir]]) {
    check(`path:${label}`, process.platform === 'win32' && path.length > 120 ? 'warn' : 'ok', `${label} length: ${path.length}`, path, [], process.platform === 'win32' && path.length > 120 ? 'Use a short build root or move the project.' : '')
  }

  const lockfiles = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock'].filter((name) => existsSync(join(config.projectRoot, name)) || existsSync(join(config.desktopDir, name)))
  check('deps:lockfile', lockfiles.length > 0 ? 'ok' : 'warn', `Lockfiles: ${lockfiles.join(', ') || 'none'}`, '', lockfiles, lockfiles.length ? '' : 'Commit a lockfile for reproducible builds.')

  const pm = packageManagerCommand(config.packageManager)
  const pmVersion = toolVersion(pm.command, [...pm.prefix, '--version'])
  check('deps:package-manager', pmVersion ? 'ok' : 'block', `${config.packageManager} ${pmVersion || 'not runnable'}`, '', [], pmVersion ? '' : 'Fix the package manager installation.')

  const caches = cacheDirs().map((dir) => {
    let bytes = 0
    const stack = [dir]
    while (stack.length > 0) {
      const current = stack.pop()
      let entries
      try { entries = readdirSync(current, { withFileTypes: true }) } catch { continue }
      for (const entry of entries) {
        const full = join(current, entry.name)
        if (entry.isDirectory()) stack.push(full)
        else { try { bytes += statSync(full).size } catch { /* ignore */ } }
      }
    }
    return { path: dir, bytes }
  })
  check('cache:electron', caches.length ? 'ok' : 'warn', `Electron cache directories: ${caches.length}`, caches.map((item) => `${item.path} (${(item.bytes / 1024 ** 2).toFixed(1)} MB)`).join('\n'), caches, caches.length ? '' : 'No Electron cache found; the first build will download binaries.')

  const network = options.skipNetwork ? [] : await Promise.all([
    probe('https://registry.npmjs.org/'),
    probe('https://npmmirror.com/mirrors/electron/'),
    probe('https://github.com/electron/electron/releases/latest'),
  ])
  for (const item of network) {
    check(`network:${new URL(item.url).hostname}`, item.ok ? 'ok' : 'warn', `Network ${item.ok ? 'reachable' : 'unreachable'}: ${item.url}`, `status=${item.status || 'n/a'} latency=${item.latencyMs}ms`, [item], item.ok ? '' : 'Check proxy/DNS/TLS or switch to a reachable mirror.')
  }

  if (config.signing.enabled) {
    if (process.platform === 'win32') {
      const cert = config.signing.windows?.certificateFile
      const hasPassword = Boolean(process.env.WINDOWS_SIGNING_PASSWORD)
      check('signing:windows', cert && existsSync(cert) && hasPassword && commandExists('signtool') ? 'ok' : 'block', 'Windows signing prerequisites', `cert=${Boolean(cert)} password=${hasPassword} signtool=${commandExists('signtool')}`, [], 'Provide the PFX path, WINDOWS_SIGNING_PASSWORD and signtool.')
    } else if (process.platform === 'darwin') {
      const identity = process.env[config.signing.macos?.identityEnv || 'APPLE_SIGNING_IDENTITY']
      check('signing:macos', identity && commandExists('codesign') ? 'ok' : 'block', 'macOS signing prerequisites', `identity=${Boolean(identity)} codesign=${commandExists('codesign')}`, [], 'Provide APPLE_SIGNING_IDENTITY and codesign.')
    }
  }

  const blocks = checks.filter((item) => item.status === 'block').length
  const warnings = checks.filter((item) => item.status === 'warn').length
  return {
    schema: 'source-to-app/doctor/v1',
    generatedAt: new Date().toISOString(),
    ok: blocks === 0,
    status: blocks > 0 ? 'blocked' : warnings > 0 ? 'warnings' : 'ready',
    summary: { checks: checks.length, blocks, warnings, passed: checks.filter((item) => item.status === 'ok').length },
    checks,
  }
}

export function formatDoctor(report) {
  const icon = { ok: '✓', warn: '!', block: '✗' }
  const lines = [``, `Doctor: ${report.status} · ${report.summary.passed} passed / ${report.summary.warnings} warnings / ${report.summary.blocks} blockers`, '']
  for (const item of report.checks) {
    lines.push(`${icon[item.status]} ${item.title}`)
    if (item.detail) lines.push(`  ${item.detail}`)
    if (item.fix) lines.push(`  fix: ${item.fix}`)
  }
  return lines.join('\n')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  let config
  try {
    config = loadConfig(process.argv.slice(2))
  } catch (error) {
    const report = { schema: 'source-to-app/doctor/v1', ok: false, status: 'blocked', error: error instanceof Error ? error.message : String(error), checks: [] }
    if (args.json) console.log(JSON.stringify(report, null, 2))
    else console.error(`✗ ${report.error}`)
    return 1
  }
  const report = await runDoctor(config, { skipNetwork: Boolean(args['skip-network']) })
  if (args.json) console.log(JSON.stringify(report, null, 2))
  else console.log(formatDoctor(report))
  return report.ok ? (report.summary.warnings > 0 ? 2 : 0) : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main()
}
