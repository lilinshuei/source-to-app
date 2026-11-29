import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { sha256File, walkArtifact } from './artifact-utils.mjs'

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', error: result.error?.message }
}

function redact(args) {
  return args.map((arg) => /password|secret|token/iu.test(arg) ? '***' : arg)
}

function signTargets(artifactDir, platform) {
  const files = walkArtifact(artifactDir)
  if (platform === 'win32') {
    return files.filter((file) => file.type === 'file' && /\.(exe|msi)$/iu.test(file.path)).map((file) => ({ path: file.path, full: file.full, kind: 'windows' }))
  }
  if (platform === 'darwin') {
    const apps = files.filter((file) => file.type === 'file' && /\.app\//iu.test(file.path)).map((file) => file.path.split('/')[0])
    const targets = [...new Set(apps)].map((path) => ({ path, full: join(artifactDir, path), kind: 'app' }))
    for (const file of files) {
      if (file.type === 'file' && /\.dmg$/iu.test(file.path)) targets.push({ path: file.path, full: file.full, kind: 'dmg' })
    }
    return targets
  }
  return []
}

export function signArtifact(config, options = {}) {
  const artifactDir = options.artifactDir || config.artifactDir
  const signing = config.signing || { enabled: false }
  const targets = signTargets(artifactDir, process.platform)
  const report = {
    schema: 'source-to-app/signature-report/v1',
    enabled: Boolean(signing.enabled),
    dryRun: Boolean(options.dryRun),
    platform: process.platform,
    targets: [],
    warnings: [],
    ok: true,
  }

  if (!signing.enabled) {
    report.warnings.push('Signing is disabled.')
    return { report, output: undefined }
  }
  if (targets.length === 0) {
    report.warnings.push(`No signable artifacts found for ${process.platform}.`)
    return { report, output: undefined }
  }

  for (const target of targets) {
    if (options.dryRun) {
      report.targets.push({ path: target.path, action: 'would-sign', ok: true })
      continue
    }
    if (process.platform === 'win32') {
      const certificate = signing.windows?.certificateFile
      const password = process.env.WINDOWS_SIGNING_PASSWORD
      if (!certificate || !existsSync(certificate) || !password) {
        report.ok = false
        report.targets.push({ path: target.path, action: 'sign', ok: false, error: 'WINDOWS_SIGNING_PASSWORD or certificate file is missing' })
        continue
      }
      const tool = signing.windows?.tool || 'signtool'
      const timestamp = signing.windows?.timestampUrl || 'http://timestamp.digicert.com'
      const args = ['sign', '/fd', 'SHA256', '/tr', timestamp, '/td', 'SHA256', '/f', certificate, '/p', password, target.full]
      const result = run(tool, args)
      const verify = result.status === 0 ? run(tool, ['verify', '/pa', '/v', target.full]) : null
      report.targets.push({
        path: target.path,
        action: 'sign',
        ok: result.status === 0 && verify?.status === 0,
        command: [tool, ...redact(args)].join(' '),
        verify: verify ? { status: verify.status, stderr: verify.stderr.slice(-2000) } : null,
        error: result.error || result.stderr.slice(-2000),
      })
    } else if (process.platform === 'darwin') {
      const identity = process.env[signing.macos?.identityEnv || 'APPLE_SIGNING_IDENTITY']
      if (!identity) {
        report.ok = false
        report.targets.push({ path: target.path, action: 'sign', ok: false, error: 'Apple signing identity is missing' })
        continue
      }
      const args = target.kind === 'app'
        ? ['--force', '--deep', '--sign', identity, target.full]
        : ['--force', '--sign', identity, target.full]
      const result = run('codesign', args)
      const verify = result.status === 0 ? run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', target.full]) : null
      report.targets.push({
        path: target.path,
        action: 'sign',
        ok: result.status === 0 && verify?.status === 0,
        command: ['codesign', ...args].join(' '),
        verify: verify ? { status: verify.status, stderr: verify.stderr.slice(-2000) } : null,
        error: result.error || result.stderr.slice(-2000),
      })
    }
  }

  report.ok = report.ok && report.targets.every((target) => target.ok)
  for (const target of report.targets) {
    if (target.ok && !options.dryRun && target.action === 'sign') {
      const original = targets.find((item) => item.path === target.path)
      if (original?.kind !== 'app') target.sha256 = sha256File(target.full)
    }
  }
  const output = resolve(options.output || join(config.projectRoot, '.source-to-app-reports', `${config.target}-signature.json`))
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`)
  return { report, output }
}
