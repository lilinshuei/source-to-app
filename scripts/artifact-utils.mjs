import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs'
import { join, relative } from 'node:path'

export function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

export function sha256File(file) {
  return sha256Buffer(readFileSync(file))
}

export function walkArtifact(root) {
  const files = []
  const stack = [root]
  while (stack.length > 0) {
    const current = stack.pop()
    let entries
    try { entries = readdirSync(current, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      const full = join(current, entry.name)
      const rel = relative(root, full).replaceAll('\\', '/')
      if (entry.isSymbolicLink()) {
        let linkname = ''
        try { linkname = readlinkSync(full) } catch { /* ignore */ }
        files.push({ path: rel, full, type: 'symlink', bytes: 0, linkname })
        continue
      }
      if (entry.isDirectory()) {
        stack.push(full)
        continue
      }
      if (!entry.isFile()) continue
      try {
        const stat = lstatSync(full)
        files.push({ path: rel, full, type: 'file', bytes: stat.size, mtimeMs: stat.mtimeMs })
      } catch { /* ignore files that disappear during the walk */ }
    }
  }
  return files.sort((left, right) => left.path.localeCompare(right.path))
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

export function topLevel(path) {
  const index = path.indexOf('/')
  return index === -1 ? '(root)' : path.slice(0, index)
}

export function extensionOf(path) {
  const name = path.split('/').pop() || ''
  const index = name.lastIndexOf('.')
  return index > 0 ? name.slice(index).toLowerCase() : '(none)'
}
