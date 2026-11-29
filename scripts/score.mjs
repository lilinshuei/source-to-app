import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadConfig, parseArgs } from './config.mjs'

function readJson(file) {
  if (!existsSync(file)) return undefined
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return undefined }
}

export function scoreBuild(inputs) {
  let score = 100
  const factors = []
  const penalize = (points, code, detail) => { score -= points; factors.push({ code, points, detail }) }

  if (inputs.doctor) {
    const blocks = inputs.doctor.summary?.blocks || inputs.doctor.checks?.filter((item) => item.status === 'block').length || 0
    const warnings = inputs.doctor.summary?.warnings || inputs.doctor.checks?.filter((item) => item.status === 'warn').length || 0
    if (blocks > 0) penalize(Math.min(40, blocks * 20), 'DOCTOR_BLOCKERS', `${blocks} blocker(s)`)
    if (warnings > 0) penalize(Math.min(12, warnings * 2), 'DOCTOR_WARNINGS', `${warnings} warning(s)`)
  } else {
    penalize(10, 'DOCTOR_MISSING', 'No doctor report supplied')
  }

  if (!inputs.manifest) penalize(20, 'MANIFEST_MISSING', 'No artifact manifest supplied')
  else if (!inputs.manifest.files?.length) penalize(10, 'MANIFEST_EMPTY', 'Manifest has no file evidence')

  if (inputs.smokeResult === undefined || inputs.smokeResult === null) penalize(10, 'SMOKE_MISSING', 'No launch smoke result supplied')
  else if (!inputs.smokeResult.ok) penalize(40, 'SMOKE_FAILED', inputs.smokeResult.error || 'Process did not meet expectations')

  if (inputs.signatureRequired && (inputs.signatureResult?.signature || inputs.manifest?.build?.signature) !== 'verified') {
    penalize(15, 'SIGNATURE_NOT_VERIFIED', 'Signing was required but not verified')
  }

  if (inputs.updatesRequired && !inputs.updatesResult?.ok) penalize(10, 'UPDATE_METADATA_INVALID', 'Update metadata is missing or invalid')

  if (inputs.sizeReport?.totalBytes > (inputs.maxBytes || 2 * 1024 ** 3)) {
    penalize(10, 'ARTIFACT_VERY_LARGE', 'Artifact exceeds the configured size threshold')
  }

  if (inputs.fingerprintDiff?.summary?.blocking > 0) penalize(15, 'FINGERPRINT_BLOCKING_DRIFT', 'Toolchain/platform differs from the last success')
  else if (inputs.fingerprintDiff?.summary?.warnings > 0) penalize(Math.min(8, inputs.fingerprintDiff.summary.warnings * 2), 'FINGERPRINT_WARNING_DRIFT', 'Toolchain/source differs from the last success')

  if (inputs.gitDirty) penalize(5, 'GIT_DIRTY', 'Build was produced from a dirty working tree')

  score = Math.max(0, Math.min(100, score))
  const grade = score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 65 ? 'C' : score >= 50 ? 'D' : 'F'
  return {
    schema: 'source-to-app/success-score/v1',
    score,
    grade,
    explanation: 'Evidence-completeness score, not a probability guarantee.',
    factors,
    recommendation: score >= 90 ? 'Ready for delivery review.' : score >= 65 ? 'Review the listed factors before delivery.' : 'Do not deliver yet; resolve blockers and missing evidence.',
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const config = loadConfig(process.argv.slice(2))
  const reports = join(config.projectRoot, '.source-to-app-reports')
  const manifest = readJson(resolve(args.manifest || join(reports, `${config.target}-manifest.json`)))
  const doctor = readJson(resolve(args.doctor || join(reports, `${config.target}-doctor.json`)))
  const smokeResult = readJson(resolve(args.smoke || join(reports, `${config.target}-smoke.json`)))
  const sizeReport = readJson(resolve(args.size || join(reports, `${config.target}-size.json`)))
  const signatureResult = readJson(resolve(args.signature || join(reports, `${config.target}-signature.json`)))
  const updatesResult = readJson(resolve(args.updates || join(reports, `${config.target}-updates.json`)))
  const fingerprintDiff = readJson(resolve(args.fingerprint || join(reports, `${config.target}-fingerprint-diff.json`)))
  const result = scoreBuild({
    manifest,
    doctor,
    smokeResult,
    sizeReport,
    signatureResult,
    updatesResult,
    fingerprintDiff,
    signatureRequired: config.signing.enabled,
    updatesRequired: config.updates.enabled,
    gitDirty: Boolean(manifest?.source?.gitDirty),
    maxBytes: (config.size?.maxMb || 2000) * 1024 * 1024,
  })
  if (args.json) console.log(JSON.stringify(result, null, 2))
  else {
    console.log(`Success score: ${result.score}/100 (${result.grade})`)
    console.log(result.explanation)
    for (const factor of result.factors) console.log(`- ${factor.code}: -${factor.points} · ${factor.detail}`)
    console.log(result.recommendation)
  }
  return result.score >= 65 ? 0 : 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main()
}
