import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export function generateProvenance(config, manifest, options = {}) {
  const statement = {
    _type: 'https://in-toto.io/Statement/v0.1',
    subject: [{
      name: options.artifactName || manifest.build.target,
      digest: { sha256: manifest.artifact.sha256 },
    }],
    predicateType: 'https://slsa.dev/provenance/v0.2',
    predicate: {
      buildType: 'https://github.com/lilinshuei/source-to-app@v2.0.0',
      builder: { id: 'source-to-app/local' },
      invocation: {
        configSource: {
          uri: config.repository?.url || 'local',
          digest: { sha1: manifest.source.gitCommit || '' },
          entryPoint: `scripts/package.mjs --target ${config.target} --mode ${config.mode}`,
        },
        parameters: {
          target: config.target,
          mode: config.mode,
          unsigned: config.unsigned,
          packageManager: config.packageManager,
          builder: config.builder,
        },
      },
      metadata: {
        buildInvocationId: options.invocationId,
        buildStartedOn: options.startedAt || manifest.generatedAt,
        buildFinishedOn: new Date().toISOString(),
        completeness: { parameters: true, environment: false, materials: true },
        reproducible: false,
      },
      materials: [
        ...manifest.source.packageJson.map((item) => ({ uri: item.path, digest: { sha256: item.sha256 } })),
        ...manifest.source.lockfiles.map((item) => ({ uri: item.path, digest: { sha256: item.sha256 } })),
      ],
    },
  }
  const output = resolve(options.output || join(config.projectRoot, '.source-to-app-reports', `${config.target}-provenance.json`))
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, `${JSON.stringify(statement, null, 2)}\n`)
  return { output, statement }
}
