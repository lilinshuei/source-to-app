#!/usr/bin/env node
/**
 * 桌面应用打包主流程。
 *
 * 一条命令完成：预检 → 配镜像 → 短路径跳板 → 挪缓存 → 构建 → 验货 → 启动冒烟 → 证据清单。
 *
 * 用法：
 *   node package.mjs --project-root . --desktop-dir apps/desktop --mode dir
 *   node package.mjs --project-root . --target win-arm64 --package-manager pnpm
 */
import { spawn } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { detectArtifactDir, findPackagedRoot, loadConfig, packageManagerCommand, tauriTarget } from './config.mjs'
import { createManifest, formatManifestSummary, writeManifest } from './manifest.mjs'
import { createDeliveryPackage } from './delivery-package.mjs'
import { generateProvenance } from './provenance.mjs'
import { generateSbom } from './sbom.mjs'
import { signArtifact } from './sign-artifact.mjs'
import { validateUpdateMetadata } from './update-metadata.mjs'
import { formatSizeReport, buildSizeReport } from './size-report.mjs'
import { runSmokeTest } from './smoke-test.mjs'
import { runDoctor } from './doctor.mjs'
import { classifyFailure, formatFailure } from './errors.mjs'
import { collectFingerprint, compareFingerprints, loadFingerprint, saveFingerprint } from './fingerprint.mjs'
import { buildDiagnostic, sanitizeText } from './diagnose.mjs'
import { scoreBuild } from './score.mjs'

let jsonMode = false
const log = (stage, message) => (jsonMode ? console.error : console.log)(`[${stage}] ${message}`)

function isDir(path) {
  try { return lstatSync(path).isDirectory() } catch { return false }
}

function ensureShortRoot(linkPath, targetPath, projectRoot, desktopDir) {
  const link = resolve(linkPath)
  const target = resolve(targetPath)
  if (link === resolve(projectRoot) || link === resolve(desktopDir)) {
    throw new Error('短路径跳板不能指向项目根或桌面端目录本身')
  }
  if (existsSync(link)) {
    const stat = lstatSync(link)
    if (!stat.isSymbolicLink()) {
      throw new Error(`短路径已存在且不是 junction：${link}`)
    }
    let actual = ''
    try { actual = realpathSync(link) } catch { /* ignore */ }
    const wanted = existsSync(target) ? realpathSync(target) : target
    if (actual && actual.toLowerCase() !== wanted.toLowerCase()) {
      throw new Error(`短路径指向了别的目录：${link} -> ${actual}`)
    }
    log('shortpath', `跳板已存在且目标正确：${link}`)
    return true
  }
  mkdirSync(dirname(link), { recursive: true })
  symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')
  log('shortpath', `已建跳板 ${link} → ${target}`)
  return true
}

function parkDirectories(dirs, parkRoot) {
  mkdirSync(parkRoot, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/gu, '-').slice(0, 19)
  const parked = []
  for (const dir of dirs) {
    if (!isDir(dir)) continue
    const dest = join(parkRoot, `${basename(dir)}-${stamp}`)
    try {
      renameSync(dir, dest)
      parked.push({ from: dir, to: dest })
      log('park', `挪走 ${basename(dir)}`)
    } catch (error) {
      log('park', `跳过 ${basename(dir)}（${error instanceof Error ? error.message.slice(0, 80) : '未知'}）`)
    }
  }
  if (parked.length > 0) {
    writeFileSync(join(parkRoot, `manifest-${stamp}.json`), `${JSON.stringify({ createdAt: new Date().toISOString(), parked }, null, 2)}\n`)
  }
  return parked
}

function rollbackParked(parked) {
  for (const item of parked) {
    if (existsSync(item.from)) {
      log('rollback', `原目录已重新生成，保留暂存：${item.to}`)
      continue
    }
    try {
      renameSync(item.to, item.from)
      log('rollback', `已恢复 ${item.from}`)
    } catch (error) {
      log('rollback', `恢复失败：${item.from}（${error instanceof Error ? error.message : String(error)}）`)
    }
  }
}

function explainFailure(text) {
  const rules = [
    { test: /ERR_PNPM_NO_SCRIPT|Missing script/iu, why: '项目里没有这个 npm script', fix: '用 --script 指定真实存在的脚本名；先看桌面端 package.json 的 scripts 字段' },
    { test: /fetch failed|ETIMEDOUT|ECONNRESET/iu, why: '网络下载失败（默认源多半在境外）', fix: '设 ELECTRON_MIRROR / npm 源指向国内镜像后重跑；或先手动把二进制放进下载缓存' },
    { test: /SAFE_DELETE_BULK_CONFIRM_REQUIRED|safe-delete/iu, why: '构建清理缓存时被批量删除保护拦下', fix: '用 --park-dir 把待清目录挪走；仍不行需在构建子进程内临时放行（要用户明确同意）' },
    { test: /文件名或扩展名太长|path too long|ENAMETOOLONG/iu, why: 'Windows 260 字符路径上限', fix: '用 --build-root-var / --build-root-path 把构建输出指到短路径' },
    { test: /DLL load failed/iu, why: '原生模块加载失败，多半也是路径过长或缺少运行库', fix: '先缩短路径；再确认 VC++ 运行库齐全' },
    { test: /证书|certificate|signing/iu, why: '该命令变体要求签名证书', fix: '加 --unsigned，或确认走的是 unsigned 脚本变体' },
    { test: /invoke this script through a pnpm|请通过 pnpm/iu, why: '脚本要求经包管理器入口调用', fix: '用 pnpm run <script>，不要直接跑 tsx' },
    { test: /EXDEV|cross-device/iu, why: '暂存区与项目不在同一个盘，无法直接移动', fix: '用 --park-dir 指定与项目同盘的目录' },
    { test: /EACCES|EPERM/iu, why: '权限不足或文件被占用', fix: '关掉正在占用产物的程序（资源管理器预览、杀软扫描），再重跑' },
  ]
  return rules.find((rule) => rule.test.test(text))
}

function runStreaming(command, argv, options) {
  return new Promise((resolvePromise) => {
    const child = spawn(command, argv, { ...options, stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true })
    let captured = ''
    const stdoutTarget = jsonMode ? process.stderr : process.stdout
    const stderrTarget = jsonMode ? process.stderr : process.stderr
    child.stdout?.on('data', (chunk) => { captured += chunk.toString(); stdoutTarget.write(chunk) })
    child.stderr?.on('data', (chunk) => { captured += chunk.toString(); stderrTarget.write(chunk) })
    child.once('error', (error) => resolvePromise({ status: 1, output: `${captured}\n${String(error)}` }))
    child.once('close', (status) => resolvePromise({ status: status ?? 1, output: captured }))
  })
}

function targetArgs(config) {
  if (config.builder === 'tauri') {
    const args = ['build', '--target', tauriTarget(config.target)]
    if (config.mode === 'dir') args.push('--no-bundle')
    return { commandArgs: args, viaScript: true }
  }
  const args = []
  if (config.mode === 'dir') args.push('--dir')
  if (config.unsigned && config.builder === 'generic') args.push('--unsigned')
  if (config.targetStyle === 'flags') {
    const [platform, arch] = config.target.split('-')
    if (platform === 'mac' && arch === 'universal') args.push('--mac', '--universal')
    else {
      args.push(`--${platform}`)
      if (arch === 'arm64') args.push('--arm64')
      else args.push('--x64')
    }
  } else {
    args.push(config.target)
  }
  return { commandArgs: args, viaScript: true }
}

async function main() {
  const config = loadConfig(process.argv.slice(2))
  jsonMode = Boolean(config.args.json)
  const reportsDir = join(config.projectRoot, '.source-to-app-reports')
  mkdirSync(reportsDir, { recursive: true })

  if (!jsonMode) {
    console.log('='.repeat(72))
    console.log('桌面应用打包')
    console.log('='.repeat(72))
  }
  log('config', `项目根 ${config.projectRoot}`)
  log('config', `桌面端 ${config.desktopDir}`)
  log('config', `${config.packageManager} / ${config.builder} / ${config.script} / ${config.mode} / ${config.target}`)
  log('config', `未签名 ${config.unsigned} · 冒烟 ${config.smoke.enabled ? 'on' : 'off'} · Doctor ${config.doctor.enabled ? 'on' : 'off'}`)

  const fingerprint = collectFingerprint(config)
  const baselineFile = join(reportsDir, 'last-success.json')
  const previousFingerprint = loadFingerprint(baselineFile)
  const fingerprintDiff = compareFingerprints(fingerprint, previousFingerprint)
  writeFileSync(join(reportsDir, `${config.target}-fingerprint.json`), `${JSON.stringify(fingerprint, null, 2)}\n`)
  writeFileSync(join(reportsDir, `${config.target}-fingerprint-diff.json`), `${JSON.stringify(fingerprintDiff, null, 2)}\n`)
  if (fingerprintDiff.hasBaseline && fingerprintDiff.changes.length > 0) {
    log('fingerprint', `检测到 ${fingerprintDiff.changes.length} 项与上次成功构建不同`)
    for (const change of fingerprintDiff.changes) log('fingerprint', `${change.field}: ${JSON.stringify(change.previous)} -> ${JSON.stringify(change.current)}`)
  }

  let doctorReport = null
  if (config.doctor.enabled) {
    log('doctor', '运行深度环境检查')
    doctorReport = await runDoctor(config, { skipNetwork: config.doctor.skipNetwork })
    writeFileSync(join(reportsDir, `${config.target}-doctor.json`), `${JSON.stringify(doctorReport, null, 2)}\n`)
    if (!doctorReport.ok) {
      log('fail', `Doctor 发现 ${doctorReport.summary.blocks} 个阻塞项`)
      if (jsonMode) console.log(JSON.stringify({ schema: 'source-to-app/build-result/v1', ok: false, stage: 'doctor', doctor: doctorReport, fingerprintDiff }, null, 2))
      return 1
    }
    log('doctor', `${doctorReport.summary.passed} 项通过 / ${doctorReport.summary.warnings} 项警告`)
  }

  const env = { ...process.env }
  env.ELECTRON_MIRROR ??= config.env.ELECTRON_MIRROR || 'https://npmmirror.com/mirrors/electron/'
  env.NODE_USE_ENV_PROXY ??= '1'
  for (const [name, value] of Object.entries(config.env)) env[name] = String(value)
  log('mirror', `ELECTRON_MIRROR=${env.ELECTRON_MIRROR}`)

  if (config.buildRootVar && config.buildRootPath) {
    ensureShortRoot(config.buildRootPath, join(config.desktopDir, '.desktop-build'), config.projectRoot, config.desktopDir)
    env[config.buildRootVar] = config.buildRootPath
    log('shortpath', `${config.buildRootVar}=${config.buildRootPath}`)
  }

  const candidates = [
    join(config.projectRoot, 'apps', 'web', 'dist'),
    join(config.desktopDir, '.desktop-build', 'targets', config.target, 'runtime'),
    join(config.desktopDir, '.desktop-build', 'targets', config.target, 'packed'),
  ]
  if (config.builder === 'electron-forge') candidates.push(join(config.desktopDir, 'out'))
  const parked = parkDirectories(candidates, config.parkDir)

  const { command, prefix } = packageManagerCommand(config.packageManager)
  const target = targetArgs(config)
  if (config.builder === 'electron-builder') {
    const outputDir = config.artifactDirSource === 'explicit'
      ? config.artifactDir
      : join(config.buildOutputDir, `${config.target}-${Date.now()}`)
    config.buildOutputDir = outputDir
    config.artifactDir = outputDir
    config.artifactDirSource = 'explicit'
    log('artifact', `构建输出目录：${outputDir}`)
  }
  const desktopPkg = JSON.parse(readFileSync(join(config.desktopDir, 'package.json'), 'utf8'))
  const hasTauriScript = typeof desktopPkg.scripts?.tauri === 'string'
  let argv
  if (config.builder === 'tauri') {
    if (hasTauriScript) argv = [...prefix, 'run', 'tauri', '--', ...target.commandArgs]
    else if (config.packageManager === 'npm') argv = [...prefix, 'exec', '--', 'tauri', ...target.commandArgs]
    else argv = [...prefix, 'exec', 'tauri', ...target.commandArgs]
  } else if (config.builder === 'electron-builder') {
    argv = [...prefix, 'run', config.script, '--', ...target.commandArgs, '--publish', 'never', `--config.directories.output=${config.buildOutputDir}`]
  } else {
    argv = [...prefix, 'run', config.script, '--', ...target.commandArgs]
  }

  log('build', `执行 ${config.packageManager} ${argv.slice(prefix.length).join(' ')}`)
  const started = Date.now()
  const { status, output } = await runStreaming(command, argv, { cwd: config.desktopDir, env, shell: /\.cmd$/iu.test(command) })
  const elapsed = Math.round((Date.now() - started) / 1000)

  if (status !== 0) {
    log('fail', `构建失败，退出码 ${status}，耗时 ${elapsed}s`)
    const failure = classifyFailure(output, { stage: 'build', target: config.target, packageManager: config.packageManager, builder: config.builder })
    writeFileSync(join(reportsDir, `${config.target}-failure.json`), `${JSON.stringify(failure, null, 2)}\n`)
    const buildLog = join(reportsDir, `${config.target}-build.log`)
    writeFileSync(buildLog, sanitizeText(output))
    const diagnostic = await buildDiagnostic(config, { logFile: buildLog, failure, doctor: doctorReport, skipNetwork: true })
    writeFileSync(join(reportsDir, `${config.target}-diagnostic.json`), `${JSON.stringify(diagnostic, null, 2)}\n`)
    if (jsonMode) {
      console.log(JSON.stringify({ schema: 'source-to-app/build-result/v1', ok: false, stage: 'build', failure, diagnostic: join(reportsDir, `${config.target}-diagnostic.json`) }, null, 2))
    } else {
      console.log(formatFailure(failure))
      console.log(`  诊断包：${join(reportsDir, `${config.target}-diagnostic.json`)}`)
    }
    if (parked.length > 0 && config.rollbackOnFailure) rollbackParked(parked)
    else if (parked.length > 0) log('park', `暂存目录保留在：${config.parkDir}`)
    return 1
  }

  log('done', `构建成功，耗时 ${elapsed}s`)
  if (config.builder === 'electron-builder') {
    config.artifactDir = findPackagedRoot(config.buildOutputDir, config.target)
    log('artifact', `识别产物目录：${config.artifactDir}`)
  } else if (config.artifactDirSource === 'auto') {
    config.artifactDir = detectArtifactDir({ desktopDir: config.desktopDir, builder: config.builder, target: config.target })
    log('artifact', `识别产物目录：${config.artifactDir}`)
  }
  const artifactDir = config.artifactDir
  if (!existsSync(artifactDir)) {
    log('fail', `构建结束但找不到产物目录：${artifactDir}`)
    if (parked.length > 0 && config.rollbackOnFailure) rollbackParked(parked)
    return 1
  }

  const sizeReport = buildSizeReport(artifactDir, config.size)
  writeFileSync(join(reportsDir, `${config.target}-size.json`), `${JSON.stringify(sizeReport, null, 2)}\n`)
  if (!jsonMode) console.log(formatSizeReport(sizeReport))

  let smokeResult = null
  if (config.smoke.enabled) {
    log('smoke', '开始启动冒烟')
    smokeResult = await runSmokeTest({
      artifact: artifactDir,
      executable: config.smoke.executable || undefined,
      executableNames: [desktopPkg.name, desktopPkg.productName, desktopPkg.build?.productName].filter(Boolean),
      args: config.smoke.args,
      timeoutMs: config.smoke.timeoutMs,
      expectExit: config.smoke.expectExit,
      isolateProfile: config.smoke.isolateProfile,
      env: config.smoke.env,
    })
    writeFileSync(join(reportsDir, `${config.target}-smoke.json`), `${JSON.stringify(smokeResult, null, 2)}\n`)
    if (!smokeResult.ok) {
      log('fail', `启动冒烟失败：exit=${smokeResult.exitCode ?? 'n/a'} error=${smokeResult.error || 'process exited early'}`)
      if (jsonMode) {
        console.log(JSON.stringify({ schema: 'source-to-app/build-result/v1', ok: false, stage: 'smoke', smoke: smokeResult, artifactDir }, null, 2))
      } else if (smokeResult.stderrTail) {
        console.log(smokeResult.stderrTail)
      }
      if (parked.length > 0 && config.rollbackOnFailure) rollbackParked(parked)
      return 1
    }
    log('smoke', `通过（${smokeResult.durationMs}ms）`)
  }

  let sbomResult = null
  if (config.sbom.enabled) {
    log('sbom', '生成 CycloneDX SBOM')
    sbomResult = generateSbom(config, { output: join(reportsDir, `${config.target}-sbom.cdx.json`) })
    log('sbom', `${sbomResult.generator} · ${sbomResult.output}`)
    for (const warning of sbomResult.warnings) log('sbom', warning)
  }

  let signatureResult = null
  if (config.signing.enabled) {
    log('sign', config.signing.dryRun ? '签名 dry-run' : '开始签名')
    const signed = signArtifact(config, { artifactDir, dryRun: config.signing.dryRun, output: join(reportsDir, `${config.target}-signature.json`) })
    signatureResult = signed.report
    if (!signed.report.ok) {
      log('fail', '签名失败')
      if (parked.length > 0 && config.rollbackOnFailure) rollbackParked(parked)
      return 1
    }
    log('sign', config.signing.dryRun ? 'dry-run 通过' : '签名与验证通过')
  }

  const manifest = createManifest(config, { artifactDir, sizeReport, smokeResult, signatureResult })
  const manifestPath = writeManifest(manifest, join(reportsDir, `${config.target}-manifest.json`))
  log('manifest', formatManifestSummary(manifest))
  log('manifest', manifestPath)

  if (config.provenance.enabled) {
    const provenance = generateProvenance(config, manifest, {
      output: join(reportsDir, `${config.target}-provenance.json`),
      startedAt: new Date(started).toISOString(),
      invocationId: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT || ''}` : undefined,
    })
    log('provenance', provenance.output)
  }

  let updatesResult = null
  if (config.updates.enabled) {
    const updates = validateUpdateMetadata(config, { artifactDir, output: join(reportsDir, `${config.target}-updates.json`) })
    updatesResult = updates.report
    if (!updates.report.ok) {
      log('fail', '更新元数据校验失败')
      for (const warning of updates.report.warnings) log('updates', warning)
      if (parked.length > 0 && config.rollbackOnFailure) rollbackParked(parked)
      return 1
    }
    log('updates', updates.output)
  }

  if (config.delivery.enabled) {
    const delivery = createDeliveryPackage(config, { artifactDir, output: join(reportsDir, `${config.target}-delivery-${Date.now()}`) })
    log('delivery', `${delivery.output} · ${delivery.bytes} bytes · sha256=${delivery.sha256}`)
  }

  const score = scoreBuild({
    manifest,
    doctor: doctorReport,
    smokeResult,
    sizeReport,
    signatureResult,
    updatesResult,
    fingerprintDiff,
    signatureRequired: config.signing.enabled,
    updatesRequired: config.updates.enabled,
    gitDirty: Boolean(manifest.source.gitDirty),
    maxBytes: (config.size?.maxMb || 2000) * 1024 * 1024,
  })
  writeFileSync(join(reportsDir, `${config.target}-score.json`), `${JSON.stringify(score, null, 2)}\n`)
  saveFingerprint(fingerprint, baselineFile)
  log('score', `${score.score}/100 (${score.grade}) · ${score.recommendation}`)

  if (jsonMode) {
    console.log(JSON.stringify({
      schema: 'source-to-app/build-result/v1',
      ok: true,
      stage: 'complete',
      target: config.target,
      artifactDir,
      manifest: manifestPath,
      score,
      reportsDir,
    }, null, 2))
  } else {
    if (parked.length > 0) console.log(`  暂存目录（确认产物无误后可删）：${config.parkDir}`)
    console.log('  下一步：node verify-artifact.mjs --artifact <产物目录> --manifest <manifest.json> --size-report')
  }
  return 0
}

process.exitCode = await main()
