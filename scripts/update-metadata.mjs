import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { sha256File, walkArtifact } from './artifact-utils.mjs'

const CANDIDATES = ['latest.yml', 'latest-mac.yml', 'latest-linux.yml', 'latest.json']

export function validateUpdateMetadata(config, options = {}) {
  const artifactDir = options.artifactDir || config.artifactDir
  const found = []
  const warnings = []
  for (const name of CANDIDATES) {
    const file = join(artifactDir, name)
    if (!existsSync(file)) continue
    const item = { name, bytes: 0, sha256: sha256File(file), version: undefined, valid: true }
    item.bytes = statSync(file).size
    if (name.endsWith('.json')) {
      try {
        const json = JSON.parse(readFileSync(file, 'utf8'))
        item.version = json.version
        item.valid = Boolean(json.version && Array.isArray(json.files))
      } catch (error) {
        item.valid = false
        warnings.push(`${name}: invalid JSON (${error.message})`)
      }
    } else {
      const text = readFileSync(file, 'utf8')
      item.version = /^version:\s*(.+)$/mu.exec(text)?.[1]?.trim()
      item.valid = Boolean(item.version)
    }
    found.push(item)
  }
  if (found.length === 0) warnings.push('No electron-updater / Tauri update metadata found in the artifact directory.')

  const artifacts = walkArtifact(artifactDir)
    .filter((file) => file.type === 'file' && /\.(exe|dmg|appimage|msi|zip)$/iu.test(file.path))
    .map((file) => ({ path: file.path, bytes: file.bytes, sha256: sha256File(file.full) }))

  const report = {
    schema: 'source-to-app/update-metadata/v1',
    target: config.target,
    channel: config.updates?.channel || 'latest',
    found,
    artifacts,
    warnings,
    ok: found.length > 0 && found.every((item) => item.valid),
  }
  const output = resolve(options.output || join(config.projectRoot, '.source-to-app-reports', `${config.target}-updates.json`))
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`)
  return { output, report }
}
