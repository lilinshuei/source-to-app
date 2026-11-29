import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { packageManagerCommand } from './config.mjs'

function run(command, args, cwd) {
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  })
}

function purl(name, version) {
  const encoded = name.replace('/', '%2f')
  return `pkg:npm/${encoded}@${version}`
}

function flattenPnpm(items, output = new Map()) {
  for (const item of items || []) {
    if (!item || typeof item !== 'object') continue
    if (item.name && item.version) {
      output.set(`${item.name}@${item.version}`, {
        type: 'library',
        name: item.name,
        version: item.version,
        purl: purl(item.name, item.version),
      })
    }
    if (item.dependencies) flattenPnpm(item.dependencies, output)
  }
  return output
}

function fallbackComponents(desktopDir) {
  const pkg = JSON.parse(readFileSync(join(desktopDir, 'package.json'), 'utf8'))
  const components = []
  for (const [name, version] of Object.entries({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) })) {
    components.push({
      type: 'library',
      name,
      version: String(version).replace(/^[\^~]/, ''),
      purl: purl(name, String(version).replace(/^[\^~]/, '')),
      properties: [{ name: 'source-to-app:resolution', value: 'declared-only' }],
    })
  }
  return components
}

export function generateSbom(config, options = {}) {
  const root = config.desktopDir
  let bom
  let generator = 'fallback'
  const warnings = []

  if (config.packageManager === 'npm' && (existsSync(join(root, 'package-lock.json')) || existsSync(join(config.projectRoot, 'package-lock.json')))) {
    try {
      const { command, prefix } = packageManagerCommand('npm')
      const text = run(command, [...prefix, 'sbom', '--sbom-format', 'cyclonedx', '--package-lock-only'], config.projectRoot)
      bom = JSON.parse(text)
      generator = 'npm-sbom'
    } catch (error) {
      warnings.push(`npm sbom failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  if (!bom && config.packageManager === 'pnpm') {
    try {
      const { command, prefix } = packageManagerCommand('pnpm')
      const text = run(command, [...prefix, 'list', '--json', '--depth', 'Infinity'], config.projectRoot)
      const parsed = JSON.parse(text)
      const components = [...flattenPnpm(Array.isArray(parsed) ? parsed : [parsed]).values()]
      bom = {
        bomFormat: 'CycloneDX',
        specVersion: '1.5',
        version: 1,
        components,
      }
      generator = 'pnpm-list'
    } catch (error) {
      warnings.push(`pnpm list failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  if (!bom) {
    bom = {
      bomFormat: 'CycloneDX',
      specVersion: '1.5',
      version: 1,
      components: fallbackComponents(root),
    }
    warnings.push('Using declared dependencies only; install dependencies or provide a supported lockfile for a complete SBOM.')
  }

  bom.serialNumber = `urn:uuid:${crypto.randomUUID()}`
  bom.metadata = {
    ...(bom.metadata || {}),
    timestamp: new Date().toISOString(),
    tools: {
      components: [{
        type: 'application',
        name: 'source-to-app',
        version: options.version || '2.0.0',
      }],
    },
    properties: [
      { name: 'source-to-app:generator', value: generator },
      { name: 'source-to-app:project', value: relative(config.projectRoot, root).replaceAll('\\', '/') || '.' },
    ],
  }

  const output = resolve(options.output || join(config.projectRoot, '.source-to-app-reports', `${config.target}-sbom.cdx.json`))
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, `${JSON.stringify(bom, null, 2)}\n`)
  return { output, bom, generator, warnings }
}
