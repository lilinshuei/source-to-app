import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { sha256Buffer, sha256File, walkArtifact } from './artifact-utils.mjs'
import { packageManagerCommand } from './config.mjs'

function git(projectRoot, args) {
  try {
    return execFileSync('git', ['-C', projectRoot, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).trim()
  } catch {
    return undefined
  }
}

function packageManagerVersion(packageManager) {
  try {
    const { command, prefix } = packageManagerCommand(packageManager)
    return execFileSync(command, [...prefix, '--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).trim()
  } catch {
    return undefined
  }
}

function collectSourceInfo(config) {
  const lockfiles = []
  for (const root of [config.projectRoot, config.desktopDir]) {
    for (const name of ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb']) {
      const file = join(root, name)
      if (existsSync(file)) {
        lockfiles.push({ path: relative(config.projectRoot, file).replaceAll('\\', '/'), sha256: sha256File(file) })
      }
    }
  }

  const desktopPkg = (() => {
    try { return JSON.parse(readFileSync(join(config.desktopDir, 'package.json'), 'utf8')) } catch { return {} }
  })()
  const deps = { ...(desktopPkg.dependencies || {}), ...(desktopPkg.devDependencies || {}) }

  return {
    gitCommit: git(config.projectRoot, ['rev-parse', 'HEAD']),
    gitTree: git(config.projectRoot, ['rev-parse', 'HEAD^{tree}']),
    gitDirty: git(config.projectRoot, ['status', '--porcelain']) || '',
    nodeVersion: process.version,
    platform: process.platform,
    arch: process.arch,
    packageManager: config.packageManager,
    packageManagerVersion: packageManagerVersion(config.packageManager),
    builder: config.builder,
    builderVersion: config.builder === 'tauri'
      ? deps['@tauri-apps/cli']
      : config.builder === 'electron-forge'
        ? deps['@electron-forge/cli']
        : deps['electron-builder'],
    lockfiles,
    packageJson: [
      join(config.projectRoot, 'package.json'),
      join(config.desktopDir, 'package.json'),
    ].filter((file) => existsSync(file)).map((file) => ({
      path: relative(config.projectRoot, file).replaceAll('\\', '/'),
      sha256: sha256File(file),
    })),
  }
}

export function createManifest(config, options = {}) {
  const artifactDir = options.artifactDir || config.artifactDir
  const files = walkArtifact(artifactDir).map((file) => {
    if (file.type === 'symlink') {
      return { path: file.path, type: 'symlink', linkname: file.linkname }
    }
    return { path: file.path, type: 'file', bytes: file.bytes, sha256: sha256File(file.full) }
  })
  const regular = files.filter((file) => file.type === 'file')
  const artifactSha256 = sha256Buffer(Buffer.from(JSON.stringify(files)))
  return {
    schema: 'source-to-app/artifact-manifest/v1',
    generatedAt: new Date().toISOString(),
    artifact: {
      directory: artifactDir,
      fileCount: regular.length,
      symlinkCount: files.length - regular.length,
      totalBytes: regular.reduce((sum, file) => sum + file.bytes, 0),
      sha256: artifactSha256,
    },
    build: {
      target: config.target,
      mode: config.mode,
      script: config.script,
      unsigned: config.unsigned,
      signature: config.unsigned ? 'unsigned' : 'not-verified',
      configFile: config.configFile ? relative(config.projectRoot, config.configFile).replaceAll('\\', '/') : undefined,
    },
    source: collectSourceInfo(config),
    expectedFiles: config.expectedFiles,
    smoke: options.smokeResult || null,
    signature: options.signatureResult || null,
    size: options.sizeReport || null,
    files,
  }
}

export function writeManifest(manifest, output) {
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, `${JSON.stringify(manifest, null, 2)}\n`)
  return output
}

export function readManifest(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

export function verifyManifest(artifactDir, manifest) {
  const failures = []
  const actual = walkArtifact(artifactDir)
  const expected = new Map(manifest.files.map((file) => [file.path, file]))
  const actualPaths = new Set(actual.map((file) => file.path))

  for (const file of actual) {
    const wanted = expected.get(file.path)
    if (!wanted) {
      failures.push(`unexpected file: ${file.path}`)
      continue
    }
    if (wanted.type !== file.type) {
      failures.push(`type mismatch: ${file.path}`)
      continue
    }
    if (file.type === 'symlink') {
      if (wanted.linkname !== file.linkname) failures.push(`symlink mismatch: ${file.path}`)
      continue
    }
    if (wanted.bytes !== file.bytes) failures.push(`size mismatch: ${file.path}`)
    let hash
    try { hash = sha256File(file.full) } catch (error) {
      failures.push(`unreadable: ${file.path} (${error.message})`)
      continue
    }
    if (wanted.sha256 !== hash) failures.push(`sha256 mismatch: ${file.path}`)
  }
  for (const path of expected.keys()) {
    if (!actualPaths.has(path)) failures.push(`missing file: ${path}`)
  }
  return { ok: failures.length === 0, failures, checked: actual.length }
}

export function formatManifestSummary(manifest) {
  return [
    `target=${manifest.build.target}`,
    `mode=${manifest.build.mode}`,
    `files=${manifest.artifact.fileCount}`,
    `bytes=${manifest.artifact.totalBytes}`,
    `git=${manifest.source.gitCommit || 'n/a'}`,
    `dirty=${manifest.source.gitDirty ? 'yes' : 'no'}`,
    `signature=${manifest.build.signature}`,
  ].join(' · ')
}
