import { extensionOf, formatBytes, sha256File, topLevel, walkArtifact } from './artifact-utils.mjs'

function add(map, key, bytes) {
  const current = map.get(key) || { bytes: 0, files: 0 }
  current.bytes += bytes
  current.files += 1
  map.set(key, current)
}

function sortMap(map) {
  return [...map.entries()]
    .map(([name, value]) => ({ name, ...value }))
    .sort((left, right) => right.bytes - left.bytes)
}

export function buildSizeReport(root, options = {}) {
  const topN = Number(options.topN || 20)
  const files = walkArtifact(root)
  const regular = files.filter((file) => file.type === 'file')
  const byTopLevel = new Map()
  const byExtension = new Map()
  let totalBytes = 0

  for (const file of regular) {
    totalBytes += file.bytes
    add(byTopLevel, topLevel(file.path), file.bytes)
    add(byExtension, extensionOf(file.path), file.bytes)
  }

  const largest = [...regular]
    .sort((left, right) => right.bytes - left.bytes)
    .slice(0, topN)
    .map((file) => ({ path: file.path, bytes: file.bytes }))

  const bySize = new Map()
  for (const file of regular) {
    if (file.bytes <= 0 || file.bytes > 100 * 1024 * 1024) continue
    const list = bySize.get(file.bytes) || []
    list.push(file)
    bySize.set(file.bytes, list)
  }

  const duplicates = []
  let duplicateBytes = 0
  for (const group of bySize.values()) {
    if (group.length < 2) continue
    const byHash = new Map()
    for (const file of group) {
      let hash
      try { hash = sha256File(file.full) } catch { continue }
      const list = byHash.get(hash) || []
      list.push(file)
      byHash.set(hash, list)
    }
    for (const matches of byHash.values()) {
      if (matches.length < 2) continue
      const bytes = matches[0].bytes * (matches.length - 1)
      duplicateBytes += bytes
      duplicates.push({ bytes, paths: matches.map((file) => file.path) })
    }
  }
  duplicates.sort((left, right) => right.bytes - left.bytes)

  return {
    totalBytes,
    fileCount: regular.length,
    symlinkCount: files.length - regular.length,
    byTopLevel: sortMap(byTopLevel).slice(0, topN),
    byExtension: sortMap(byExtension).slice(0, topN),
    largest,
    duplicates: duplicates.slice(0, topN),
    duplicateBytes,
  }
}

export function formatSizeReport(report) {
  const lines = []
  lines.push(`总体积：${formatBytes(report.totalBytes)}（${report.fileCount} 个文件，${report.symlinkCount} 个符号链接）`)
  lines.push('')
  lines.push('按顶层目录：')
  for (const item of report.byTopLevel) {
    lines.push(`  ${item.name.padEnd(24)} ${formatBytes(item.bytes).padStart(10)}  ${item.files} files`)
  }
  lines.push('')
  lines.push('按扩展名：')
  for (const item of report.byExtension) {
    lines.push(`  ${item.name.padEnd(24)} ${formatBytes(item.bytes).padStart(10)}  ${item.files} files`)
  }
  if (report.largest.length > 0) {
    lines.push('')
    lines.push('最大文件：')
    for (const item of report.largest.slice(0, 10)) {
      lines.push(`  ${formatBytes(item.bytes).padStart(10)}  ${item.path}`)
    }
  }
  if (report.duplicates.length > 0) {
    lines.push('')
    lines.push(`重复文件可回收：${formatBytes(report.duplicateBytes)}`)
    for (const item of report.duplicates.slice(0, 10)) {
      lines.push(`  ${formatBytes(item.bytes)}  ${item.paths.join('  ==  ')}`)
    }
  }
  return lines.join('\n')
}
