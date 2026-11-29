#!/usr/bin/env node
/**
 * 产物校验：文件、体积、关键文件、ASAR 新鲜度、manifest 哈希与体积报告。
 *
 * 用法：
 *   node verify-artifact.mjs --artifact <产物目录>
 *   node verify-artifact.mjs --artifact <产物目录> --expect resources/model.bin
 *   node verify-artifact.mjs --artifact <产物目录> --expect-in-asar "new-build-marker"
 *   node verify-artifact.mjs --artifact <产物目录> --manifest report.json --size-report --json
 *
 * 退出码：0 = 通过；1 = 有阻塞问题。
 */
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { walkArtifact } from './artifact-utils.mjs'
import { parseArgs } from './config.mjs'
import { readManifest, verifyManifest } from './manifest.mjs'
import { buildSizeReport, formatSizeReport } from './size-report.mjs'

function fileIncludesString(file, needle) {
  const fd = openSync(file, 'r')
  const chunkSize = 1024 * 1024
  const buffer = Buffer.alloc(chunkSize)
  const overlap = Buffer.alloc(Math.max(0, Buffer.byteLength(needle) - 1))
  let overlapLength = 0
  try {
    while (true) {
      const bytes = readSync(fd, buffer, 0, chunkSize, null)
      if (bytes <= 0) break
      const combined = Buffer.concat([overlap.subarray(0, overlapLength), buffer.subarray(0, bytes)])
      if (combined.includes(Buffer.from(needle))) return true
      overlapLength = Math.min(overlap.length, combined.length)
      combined.copy(overlap, 0, combined.length - overlapLength, combined.length)
    }
    return false
  } finally {
    closeSync(fd)
  }
}

function findExecutables(artifact) {
  const entries = walkArtifact(artifact)
  return entries.filter((file) => file.type === 'file' && (
    file.path.toLowerCase().endsWith('.exe')
    || file.path.toLowerCase().endsWith('.appimage')
    || /\.app\/Contents\/MacOS\//iu.test(file.path)
  ))
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  if (typeof args.artifact !== 'string') {
    console.error('用法：node verify-artifact.mjs --artifact <产物目录> [--expect <相对路径>]... [--expect-in-asar <字符串>]... [--manifest <文件>] [--size-report] [--json]')
    return 1
  }
  const artifact = resolve(args.artifact)
  if (!existsSync(artifact)) {
    console.error(`✗ 产物目录不存在：${artifact}`)
    return 1
  }

  const files = walkArtifact(artifact)
  const regular = files.filter((file) => file.type === 'file')
  const totalBytes = regular.reduce((sum, file) => sum + file.bytes, 0)
  const newest = regular.reduce((max, file) => Math.max(max, file.mtimeMs || 0), 0)
  const problems = []
  const warnings = []

  const ageHours = (Date.now() - newest) / 36e6
  if (newest > 0 && ageHours > 24) warnings.push(`产物最新文件已是 ${ageHours.toFixed(1)} 小时前`)

  const executables = findExecutables(artifact)
  if (executables.length === 0) warnings.push('没有找到 .exe / .AppImage / .app 可执行文件')

  for (const rel of args.expect || []) {
    if (typeof rel !== 'string') continue
    const full = join(artifact, rel)
    if (!existsSync(full)) problems.push(`关键文件缺失：${rel}`)
  }

  const asarEntry = files.find((file) => file.type === 'file' && (
    file.path === 'resources/app.asar'
    || file.path.endsWith('/Contents/Resources/app.asar')
  ))
  const asarPath = asarEntry?.full || join(artifact, 'resources', 'app.asar')
  for (const needle of args.expectInAsar || []) {
    if (typeof needle !== 'string') continue
    if (!existsSync(asarPath)) {
      problems.push(`找不到 app.asar，无法校验包内代码：${needle}`)
      continue
    }
    if (!fileIncludesString(asarPath, needle)) problems.push(`包内缺少「${needle}」——可能打的是旧代码`)
  }

  let manifestResult = null
  if (typeof args.manifest === 'string') {
    const manifest = readManifest(resolve(args.manifest))
    manifestResult = verifyManifest(artifact, manifest)
    if (!manifestResult.ok) problems.push(...manifestResult.failures.map((item) => `manifest：${item}`))
  }

  const sizeReport = args['size-report'] ? buildSizeReport(artifact, { topN: 20 }) : null
  if (sizeReport && sizeReport.totalBytes > 2 * 1024 ** 3) {
    warnings.push('产物超过 2GB，NSIS 可能溢出；建议 7z 自解压或资源包拆分')
  }

  const result = {
    ok: problems.length === 0,
    artifact,
    fileCount: regular.length,
    symlinkCount: files.length - regular.length,
    totalBytes,
    newest: newest ? new Date(newest).toISOString() : null,
    executables: executables.map((file) => file.path),
    expectedFiles: (args.expect || []).filter((item) => typeof item === 'string'),
    expectInAsar: (args.expectInAsar || []).filter((item) => typeof item === 'string'),
    manifest: manifestResult,
    sizeReport,
    warnings,
    problems,
  }

  if (args.json) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    console.log('='.repeat(72))
    console.log('产物校验')
    console.log('='.repeat(72))
    console.log(`目录：${artifact}`)
    console.log(`文件数：${result.fileCount} · 符号链接：${result.symlinkCount} · 总体积：${(totalBytes / 1024 ** 3).toFixed(2)} GB`)
    if (result.newest) console.log(`最新文件时间：${result.newest}`)
    for (const exe of result.executables) console.log(`✓ 可执行文件 ${exe}`)
    for (const rel of result.expectedFiles) console.log(`✓ 关键文件存在 ${rel}`)
    for (const needle of result.expectInAsar) console.log(`✓ 包内含「${needle}」`)
    if (manifestResult) console.log(`${manifestResult.ok ? '✓' : '✗'} manifest 校验：${manifestResult.checked} 个文件`)
    for (const warning of warnings) console.log(`! ${warning}`)
    for (const problem of problems) console.log(`✗ ${problem}`)
    if (sizeReport) console.log('\n' + formatSizeReport(sizeReport))
    console.log('-'.repeat(72))
    console.log(problems.length === 0 ? '结论：通过。' : `结论：${problems.length} 项待确认，见上方 ✗ / ! 标记。`)
  }
  return result.ok ? 0 : 1
}

process.exitCode = main()
