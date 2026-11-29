#!/usr/bin/env node
/**
 * 打包前环境体检。不构建、不修改项目文件。
 *
 * 用法：
 *   node preflight.mjs --project-root <项目根> [--desktop-dir apps/desktop]
 *   node preflight.mjs --project-root <项目根> --target win-arm64 --package-manager pnpm
 *
 * 退出码：0 = 可以开打；1 = 有阻塞项；2 = 有警告但可继续。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { loadConfig, packageManagerCommand, parseArgs, platformToken } from './config.mjs'

const results = []
let jsonMode = false
const push = (level, title, detail, fix) => results.push({ level, title, detail, fix })

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return undefined }
}

function minMajor(range) {
  if (typeof range !== 'string') return undefined
  const match = /(\d+)(?:\.(\d+))?/u.exec(range.replace(/[^0-9.]/gu, ' ').trim())
  return match ? Number(match[1]) : undefined
}

function countEntries(dir, limit = 5000) {
  let count = 0
  const stack = [dir]
  while (stack.length > 0 && count <= limit) {
    const current = stack.pop()
    let entries
    try { entries = readdirSync(current, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      count += 1
      if (count > limit) break
      try { if (entry.isDirectory()) stack.push(join(current, entry.name)) } catch { /* ignore */ }
    }
  }
  return count
}

function main() {
  const args = parseArgs(process.argv.slice(2))
  jsonMode = Boolean(args.json)
  let config
  try {
    config = loadConfig(process.argv.slice(2))
  } catch (error) {
    push('block', '配置无效', error instanceof Error ? error.message : String(error), '修正 .source-to-app.json 或命令行参数')
    return finish()
  }

  const rootPkg = readJson(join(config.projectRoot, 'package.json'))
  const desktopPkg = readJson(join(config.desktopDir, 'package.json'))
  if (!rootPkg) push('block', '项目根没有可解析的 package.json', config.projectRoot, '用 --project-root 指向真正的项目根')
  if (!desktopPkg) push('block', '桌面端子目录没有可解析的 package.json', config.desktopDir, '用 --desktop-dir 指向含 package.json 的子目录')

  const required = minMajor(rootPkg?.engines?.node)
  const current = Number(process.versions.node.split('.')[0])
  if (required !== undefined && current < required) {
    push('block', `Node 版本过低：需要 >= ${required}，当前 ${process.versions.node}`, '项目 engines 声明的版本比当前运行时高', '切到满足要求的 Node 再跑')
  } else {
    push('ok', `Node 版本 ${process.versions.node}${required !== undefined ? `（要求 >= ${required}）` : '（项目未声明 engines）'}`)
  }

  if (process.platform === 'win32' && config.projectRoot.length > 120) {
    push('warn', `项目路径偏长（${config.projectRoot.length} 字符）`, '构建输出会继续叠加路径，容易触发 Windows 260 字符上限', '用 --build-root-var / --build-root-path 把构建输出指到短路径')
  } else {
    push('ok', `项目路径长度 ${config.projectRoot.length} 字符`)
  }

  try {
    const drive = config.projectRoot.slice(0, 2)
    const out = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-PSDrive ${drive[0]}).Free`], { encoding: 'utf8' }).trim()
    const freeGb = Number(out) / 1024 ** 3
    if (Number.isFinite(freeGb)) {
      if (freeGb < 5) push('block', `磁盘可用空间不足：${freeGb.toFixed(1)} GB`, `${drive} 剩余空间`, '至少留 10 GB')
      else if (freeGb < 15) push('warn', `磁盘可用空间偏紧：${freeGb.toFixed(1)} GB`, `${drive} 剩余空间`, '建议清出 15 GB 以上')
      else push('ok', `磁盘可用空间 ${freeGb.toFixed(1)} GB`)
    }
  } catch {
    push('warn', '读不到磁盘可用空间', 'PowerShell 调用失败', '手动确认剩余空间 > 15 GB')
  }

  const mirrors = [
    ['ELECTRON_MIRROR', 'Electron 二进制镜像', 'https://npmmirror.com/mirrors/electron/'],
    ['npm_config_registry', 'npm 源', 'https://registry.npmmirror.com'],
  ]
  for (const [name, label, example] of mirrors) {
    const value = process.env[name] || config.env[name]
    if (!value) {
      push('warn', `${label}未设置（${name}）`, '默认会走境外源，国内大概率超时', `设 ${name} 指向国内镜像，例如 ${example}`)
    } else if (/npmmirror|taobao|aliyun|cnpm|huaweicloud|tencent/iu.test(value)) {
      push('ok', `${label}已是国内源：${value}`)
    } else {
      push('warn', `${label}指向境外源：${value}`, '可能超时', `换成国内镜像，例如 ${example}`)
    }
  }

  try {
    const { command, prefix } = packageManagerCommand(config.packageManager)
    const version = execFileSync(command, [...prefix, '--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim()
    push('ok', `包管理器 ${config.packageManager} 可用（${version}）`)
  } catch {
    push('block', `包管理器 ${config.packageManager} 不可用`, '命令执行失败', `安装 ${config.packageManager} 并确认在 PATH 中`)
  }

  push('ok', `构建器识别为 ${config.builder}`)
  if (config.builder !== 'tauri') {
    const scripts = desktopPkg?.scripts || {}
    if (typeof scripts[config.script] === 'string') push('ok', `打包脚本存在：${config.script}`)
    else push('warn', `桌面端没有 ${config.script} 脚本`, Object.keys(scripts).join(', ').slice(0, 200), '用 --script 指定真实脚本名')
  } else {
    push('ok', 'Tauri 项目将走 tauri build')
  }

  const targetPlatform = config.target.split('-')[0]
  if (targetPlatform !== platformToken()) {
    push('warn', `目标平台 ${config.target} 与当前平台 ${platformToken()} 不同`, '本机只能做有限交叉构建，完整产物通常需要对应平台的 CI runner', '在 GitHub Actions 矩阵或目标系统上构建')
  } else {
    push('ok', `目标平台匹配：${config.target}`)
  }

  const artifactParent = config.artifactDir
  push('ok', `预期产物目录：${artifactParent}`)
  if (config.buildRootVar) push('ok', `短路径变量通过安全校验：${config.buildRootVar}`)

  const residualCandidates = [
    join(config.projectRoot, 'apps', 'web', 'dist'),
    join(config.desktopDir, '.desktop-build', 'targets', config.target, 'runtime'),
    join(config.desktopDir, '.desktop-build', 'targets', config.target, 'packed'),
  ]
  for (const dir of residualCandidates) {
    if (!existsSync(dir)) continue
    const count = countEntries(dir)
    if (count > 50) push('warn', `构建残留 ${count}+ 个条目`, dir, 'package.mjs 会先挪到暂存区；也可手动清理')
    else push('ok', `构建残留很少：${dir}`)
  }

  return finish()
}

function finish() {
  const blocks = results.filter((result) => result.level === 'block').length
  const warns = results.filter((result) => result.level === 'warn').length
  const passed = results.filter((result) => result.level === 'ok').length
  if (jsonMode) {
    console.log(JSON.stringify({
      schema: 'source-to-app/preflight/v1',
      ok: blocks === 0,
      status: blocks > 0 ? 'blocked' : warns > 0 ? 'warnings' : 'ready',
      summary: { checks: results.length, blocks, warnings: warns, passed },
      checks: results.map((result) => ({ id: result.title, status: result.level, detail: result.detail, fix: result.fix })),
    }, null, 2))
    return blocks > 0 ? 1 : warns > 0 ? 2 : 0
  }
  const icon = { ok: '✓', warn: '!', block: '✗' }
  console.log('='.repeat(72))
  console.log('打包环境体检')
  console.log('='.repeat(72))
  for (const result of results) {
    console.log(`${icon[result.level]} ${result.title}`)
    if (result.level !== 'ok' && result.detail) console.log(`    现象：${result.detail}`)
    if (result.level !== 'ok' && result.fix) console.log(`    处理：${result.fix}`)
  }
  console.log('-'.repeat(72))
  console.log(`阻塞 ${blocks} 项 / 警告 ${warns} 项 / 通过 ${passed} 项`)
  if (blocks > 0) { console.log('结论：先修阻塞项再打包'); return 1 }
  if (warns > 0) { console.log('结论：可以打，但建议先处理警告'); return 2 }
  console.log('结论：环境就绪，可以打包')
  return 0
}

process.exitCode = main()
