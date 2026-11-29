import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs, validateEnvName } from './config.mjs'

function findExecutable(artifact, names = []) {
  const entries = readdirSync(artifact, { withFileTypes: true })
  const lowered = names.filter(Boolean).map((name) => String(name).toLowerCase())
  if (process.platform === 'win32') {
    const exe = entries.find((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.exe') && (
      lowered.length === 0 || lowered.some((name) => entry.name.toLowerCase() === `${name}.exe`)
    )) || entries.find((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.exe'))
    if (exe) return join(artifact, exe.name)
  }
  if (process.platform === 'darwin') {
    const app = entries.find((entry) => entry.isDirectory() && entry.name.endsWith('.app') && (
      lowered.length === 0 || lowered.some((name) => entry.name.toLowerCase() === `${name}.app`)
    )) || entries.find((entry) => entry.isDirectory() && entry.name.endsWith('.app'))
    if (app) {
      const macDir = join(artifact, app.name, 'Contents', 'MacOS')
      if (existsSync(macDir)) {
        const binary = readdirSync(macDir).find((name) => !name.startsWith('.'))
        if (binary) return join(macDir, binary)
      }
    }
  }
  const appImage = entries.find((entry) => entry.isFile() && entry.name.endsWith('.AppImage'))
  if (appImage) return join(artifact, appImage.name)
  const helpers = new Set(['chrome-sandbox', 'crashpad_handler', 'libegl.so', 'libglesv2.so', 'vk_swiftshader.so', 'ffmpeg'])
  const linuxBinary = entries.find((entry) => entry.isFile() && !entry.name.includes('.') && !helpers.has(entry.name.toLowerCase()) && (
    lowered.length === 0 || lowered.includes(entry.name.toLowerCase())
  )) || entries.find((entry) => entry.isFile() && !entry.name.includes('.') && !helpers.has(entry.name.toLowerCase()))
  if (linuxBinary) return join(artifact, linuxBinary.name)
  return undefined
}

function makeIsolatedEnv(baseEnv, extraEnv) {
  const root = join(tmpdir(), `source-to-app-smoke-${Date.now()}-${process.pid}`)
  const env = { ...baseEnv }
  for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP']) {
    const dir = join(root, name.toLowerCase())
    mkdirSync(dir, { recursive: true })
    env[name] = dir
  }
  mkdirSync(root, { recursive: true })
  if (process.platform === 'linux') {
    for (const name of ['XDG_RUNTIME_DIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME']) {
      const dir = join(root, name.toLowerCase())
      mkdirSync(dir, { recursive: true })
      env[name] = dir
    }
    try { chmodSync(env.XDG_RUNTIME_DIR, 0o700) } catch { /* ignore */ }
  }
  for (const [name, value] of Object.entries(extraEnv || {})) {
    validateEnvName(name)
    env[name] = String(value)
  }
  env.SMOKE_TEST = env.SMOKE_TEST || '1'
  env.ELECTRON_ENABLE_LOGGING = env.ELECTRON_ENABLE_LOGGING || '1'
  return { env, root }
}

function killTree(child) {
  if (!child.pid) return
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    } catch { /* ignore */ }
  } else {
    try { process.kill(-child.pid, 'SIGTERM') } catch { /* ignore */ }
  }
}

function tail(text, max = 4000) {
  if (text.length <= max) return text
  return text.slice(-max)
}

export async function runSmokeTest(options) {
  const artifact = resolve(options.artifact)
  if (!existsSync(artifact)) throw new Error(`产物目录不存在：${artifact}`)
  const executable = options.executable
    ? (isAbsolute(options.executable) ? options.executable : join(artifact, options.executable))
    : findExecutable(artifact, options.executableNames || [])
  if (!executable || !existsSync(executable)) {
    throw new Error(`找不到可执行文件：${executable || '(auto-detect failed)'}`)
  }

  const args = Array.isArray(options.args) ? options.args : []
  const timeoutMs = Number(options.timeoutMs || 10000)
  const expectExit = options.expectExit === undefined || options.expectExit === null ? null : Number(options.expectExit)
  const isolated = options.isolateProfile !== false
  const { env, root } = isolated
    ? makeIsolatedEnv(process.env, options.env || {})
    : { env: { ...process.env, ...(options.env || {}), SMOKE_TEST: process.env.SMOKE_TEST || '1' }, root: tmpdir() }

  const started = Date.now()
  const child = spawn(executable, args, {
    cwd: options.cwd || artifact,
    env,
    detached: process.platform !== 'win32',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  child.stdout?.on('data', (chunk) => { stdout = (stdout + chunk.toString()).slice(-1_000_000) })
  child.stderr?.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-1_000_000) })

  const exited = new Promise((resolvePromise) => {
    child.once('error', (error) => resolvePromise({ code: null, signal: null, error: error.message }))
    child.once('close', (code, signal) => resolvePromise({ code, signal, error: null }))
  })

  let result
  if (expectExit !== null) {
    result = await Promise.race([
      exited,
      new Promise((resolvePromise) => setTimeout(() => resolvePromise({ code: null, signal: null, error: 'TIMEOUT' }), timeoutMs)),
    ])
    if (result.error === 'TIMEOUT') {
      killTree(child)
      await exited.catch(() => {})
    }
  } else {
    const earlyExit = await Promise.race([
      exited.then((value) => ({ early: true, value })),
      new Promise((resolvePromise) => setTimeout(() => resolvePromise({ early: false }), timeoutMs)),
    ])
    if (earlyExit.early) {
      result = earlyExit.value
    } else {
      killTree(child)
      const afterKill = await exited.catch(() => ({ code: null, signal: null, error: null }))
      result = { code: null, signal: afterKill.signal, error: null, aliveAtTimeout: true }
    }
  }

  const durationMs = Date.now() - started
  const ok = expectExit !== null
    ? result.code === expectExit
    : result.aliveAtTimeout === true

  return {
    schema: 'source-to-app/smoke-result/v1',
    ok,
    executable,
    args,
    timeoutMs,
    expectExit,
    durationMs,
    exitCode: result.code,
    signal: result.signal,
    error: result.error,
    isolated,
    profileRoot: isolated ? root : undefined,
    stdoutTail: tail(stdout),
    stderrTail: tail(stderr),
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (typeof args.artifact !== 'string') {
    console.error('用法：node smoke-test.mjs --artifact <产物目录> [--executable <程序>] [--timeout-ms 10000] [--expect-exit 0] [--output report.json] [--json]')
    return 1
  }
  const smokeEnv = {}
  for (const pair of args.smokeEnv || []) {
    const index = pair.indexOf('=')
    if (index > 0) smokeEnv[pair.slice(0, index)] = pair.slice(index + 1)
  }
  const result = await runSmokeTest({
    artifact: args.artifact,
    executable: typeof args.executable === 'string' ? args.executable : undefined,
    executableNames: typeof args['executable-name'] === 'string' ? [args['executable-name']] : [],
    args: typeof args.args === 'string' ? JSON.parse(args.args) : [],
    timeoutMs: typeof args['timeout-ms'] === 'string' ? Number(args['timeout-ms']) : 10000,
    expectExit: typeof args['expect-exit'] === 'string' ? Number(args['expect-exit']) : null,
    isolateProfile: args['isolate-profile'] !== false,
    env: smokeEnv,
    cwd: typeof args.cwd === 'string' ? resolve(args.cwd) : undefined,
  })
  if (typeof args.output === 'string') {
    const output = resolve(args.output)
    mkdirSync(dirname(output), { recursive: true })
    writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`)
  }
  if (args.json) console.log(JSON.stringify(result, null, 2))
  else {
    console.log(result.ok ? '✓ 启动冒烟通过' : '✗ 启动冒烟失败')
    console.log(`程序：${result.executable}`)
    console.log(`耗时：${result.durationMs}ms · exit=${result.exitCode ?? 'n/a'} · signal=${result.signal ?? 'n/a'}`)
    if (result.stdoutTail) console.log('--- stdout ---\n' + result.stdoutTail)
    if (result.stderrTail) console.log('--- stderr ---\n' + result.stderrTail)
  }
  return result.ok ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main()
}
