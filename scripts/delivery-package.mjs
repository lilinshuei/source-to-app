import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { sha256File, walkArtifact } from './artifact-utils.mjs'

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', error: result.error?.message }
}

function copyIfExists(source, destination) {
  if (!existsSync(source)) return false
  cpSync(source, destination, { recursive: true })
  return true
}

export function createDeliveryPackage(config, options = {}) {
  const artifactDir = options.artifactDir || config.artifactDir
  const reportsDir = join(config.projectRoot, '.source-to-app-reports')
  const stamp = new Date().toISOString().replace(/[:.]/gu, '-').slice(0, 19)
  const staging = join(tmpdir(), `source-to-app-delivery-${config.target}-${stamp}`)
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(join(staging, 'artifact'), { recursive: true })
  mkdirSync(join(staging, 'evidence'), { recursive: true })
  cpSync(artifactDir, join(staging, 'artifact'), { recursive: true })

  const evidence = [
    `${config.target}-manifest.json`,
    `${config.target}-size.json`,
    `${config.target}-smoke.json`,
    `${config.target}-sbom.cdx.json`,
    `${config.target}-provenance.json`,
    `${config.target}-signature.json`,
    `${config.target}-updates.json`,
  ]
  for (const name of evidence) copyIfExists(join(reportsDir, name), join(staging, 'evidence', name))

  const releaseNotes = options.releaseNotes || config.delivery?.releaseNotes || `# ${config.target}\n\nBuilt with source-to-app.\n`
  writeFileSync(join(staging, 'RELEASE-NOTES.md'), releaseNotes.endsWith('\n') ? releaseNotes : `${releaseNotes}\n`)

  const sums = walkArtifact(staging)
    .filter((file) => file.type === 'file' && file.path !== 'SHA256SUMS.txt')
    .map((file) => `${sha256File(file.full)}  ${file.path}`)
    .sort()
  writeFileSync(join(staging, 'SHA256SUMS.txt'), `${sums.join('\n')}\n`)

  const outputBase = resolve(options.output || join(reportsDir, `${config.target}-delivery-${stamp}`))
  mkdirSync(dirname(outputBase), { recursive: true })
  let output = `${outputBase}.tar.gz`
  let format = 'tar.gz'
  let result = run('tar', ['-czf', output, '-C', dirname(staging), basename(staging)])
  if (result.status !== 0) {
    output = `${outputBase}.zip`
    format = 'zip'
    const script = `Compress-Archive -Path '${staging}\\*' -DestinationPath '${output}' -Force`
    result = run('powershell', ['-NoProfile', '-Command', script])
  }
  rmSync(staging, { recursive: true, force: true })
  if (result.status !== 0) {
    throw new Error(`delivery package failed: ${result.error || result.stderr}`)
  }
  return {
    output,
    format,
    bytes: statSync(output).size,
    sha256: sha256File(output),
    files: sums.length,
  }
}
