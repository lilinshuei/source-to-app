import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadConfig, parseArgs } from './config.mjs'
import { runDoctor } from './doctor.mjs'
import { classifyFailure } from './errors.mjs'
import { collectFingerprint } from './fingerprint.mjs'
import { walkArtifact } from './artifact-utils.mjs'

const SECRET_PATTERNS = [
  [/\b(?:sk|ghp|github_pat|npm)_[A-Za-z0-9_]{12,}\b/giu, '[REDACTED_TOKEN]'],
  [/Bearer\s+[A-Za-z0-9._~+/=-]+/giu, 'Bearer [REDACTED]'],
  [/((?:password|passwd|token|secret|api[_-]?key)\s*[:=]\s*)[^\s,;]+/giu, '$1[REDACTED]'],
  [/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu, '[REDACTED_EMAIL]'],
  [/\b\d{3}-?\d{2}-?\d{4}\b/gu, '[REDACTED_ID]'],
]

export function sanitizeText(text) {
  let output = String(text || '')
  for (const [pattern, replacement] of SECRET_PATTERNS) output = output.replace(pattern, replacement)
  return output.slice(-60000)
}

function environmentKeys() {
  const keys = [
    'ELECTRON_MIRROR', 'NODE_USE_ENV_PROXY', 'npm_config_registry', 'npm_config_proxy',
    'HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY', 'CI', 'GITHUB_ACTIONS',
    'WINDOWS_SIGNING_PASSWORD', 'APPLE_SIGNING_IDENTITY', 'APPLE_ID', 'APPLE_TEAM_ID',
  ]
  return keys.filter((key) => process.env[key] !== undefined).sort()
}

function artifactSummary(config) {
  if (!existsSync(config.artifactDir)) return { exists: false }
  const files = walkArtifact(config.artifactDir)
  const regular = files.filter((file) => file.type === 'file')
  return {
    exists: true,
    fileCount: regular.length,
    symlinkCount: files.length - regular.length,
    totalBytes: regular.reduce((sum, file) => sum + file.bytes, 0),
    largest: [...regular].sort((left, right) => right.bytes - left.bytes).slice(0, 20).map((file) => ({ path: file.path, bytes: file.bytes })),
  }
}

export async function buildDiagnostic(config, options = {}) {
  const logText = options.logFile && existsSync(options.logFile) ? sanitizeText(readFileSync(options.logFile, 'utf8')) : ''
  const failure = options.failure || (logText ? classifyFailure(logText, { stage: options.stage || 'build' }) : null)
  const doctor = options.doctor || await runDoctor(config, { skipNetwork: options.skipNetwork })
  return {
    schema: 'source-to-app/diagnostic/v1',
    generatedAt: new Date().toISOString(),
    project: {
      root: config.projectRoot,
      desktopDir: config.desktopDir,
      packageManager: config.packageManager,
      builder: config.builder,
      target: config.target,
      mode: config.mode,
      configFile: config.configFile || null,
    },
    fingerprint: collectFingerprint(config),
    doctor,
    artifact: artifactSummary(config),
    environmentKeys: environmentKeys(),
    log: logText ? { file: options.logFile, bytes: statSync(options.logFile).size, tail: logText } : null,
    failure,
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const config = loadConfig(process.argv.slice(2))
  const report = await buildDiagnostic(config, {
    logFile: typeof args.log === 'string' ? resolve(args.log) : undefined,
    stage: typeof args.stage === 'string' ? args.stage : undefined,
    skipNetwork: Boolean(args['skip-network']),
    failure: args.failure && typeof args.failure === 'string' ? classifyFailure(args.failure) : undefined,
  })
  const output = resolve(args.output || join(config.projectRoot, '.source-to-app-reports', `diagnostic-${Date.now()}.json`))
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`)
  if (args.json) console.log(JSON.stringify({ output, report }, null, 2))
  else {
    console.log(`Diagnostic bundle: ${output}`)
    console.log(`Doctor: ${report.doctor.status}`)
    console.log(`Failure: ${report.failure?.code || 'none'}`)
  }
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main()
}
