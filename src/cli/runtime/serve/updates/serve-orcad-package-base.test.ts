import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ORCAD_TARBALL_CORE_ARTIFACTS } from '../../../../shared/remote-runtime/serve-supervisor/orcad-supervised-update-handoff'
import { formatServeRuntimeSelection } from '../../../../shared/remote-runtime/serve-supervisor/orcad-local-serve-selection'
import { selectSupervisedOrcadBoot } from './serve-orcad-slot-selection'
import { ACTIVE, createProfile, HOST, NODE_SHA } from './testing/supervised-orcad-profile-fixture'

const PACKAGE_BUILD = '0.1.0+222222222222'

afterEach(() => vi.unstubAllEnvs())

it.skipIf(process.platform !== 'linux')(
  'keeps a custom server CLI on its bundled server with an equally recent active slot',
  async () => {
    const { appRoot, userDataPath, activeDir } = await createProfile({ baseAppVersion: '1.4.300' })
    const node = process.env.ORCA_TEST_NODE_EXECUTABLE ?? process.execPath
    const base = join(appRoot, 'orcad')
    const cli = join(base, 'out', 'cli', 'index.js')
    const entry = join(base, 'orcad-server.js')
    const selection = formatServeRuntimeSelection({
      kind: 'orcad',
      runtime: node,
      entry,
      version: '0.1.0+111111111111'
    })
    await mkdir(join(appRoot, 'out', 'main', 'orcad'), { recursive: true })
    await writeFile(
      join(appRoot, 'out', 'main', 'orcad', 'orcad-local-serve-selection-entry.js'),
      `console.log(${JSON.stringify(selection)})`
    )
    for (const dir of [base, activeDir]) {
      await writeFile(join(dir, 'out', 'package.json'), '{"version":"1.4.300"}')
    }
    await writeFile(entry, "console.error('started base')")
    await writeFile(join(activeDir, 'out', 'cli', 'index.js'), "console.error('started slot')")
    const run = async (flag: string) => {
      await promisify(execFile)(
        node,
        [
          '--input-type=module',
          '-e',
          "import { buildOrcadCli } from './config/scripts/orcad-distribution/server-bundle/orcad-entry-build.mjs'; await buildOrcadCli(process.argv[1])",
          cli
        ],
        { env: { ...process.env, ORCA_SELF_UPDATE_DISABLED: flag } }
      )
      const child = spawn(node, [cli, 'serve', '--supervise', '--port', '0'], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ORCA_USER_DATA_PATH: userDataPath },
        timeout: 10000
      })
      let output = ''
      child.stderr.on('data', (chunk) => {
        output += chunk
        if (output.includes('started base')) {
          child.kill()
        }
      })
      await once(child, 'close')
      return output
    }
    expect(await run('0')).toContain('started slot')
    expect(await run('1')).toContain('started base')
  },
  30000
)

/** A desktop package beside the profile, whose serve has unpacked its server into the profile. */
async function createPackageProfile(packageVersion: string) {
  const profile = await createProfile()
  const resources = join(profile.appRoot, '..', 'Orca', 'resources')
  const appRoot = join(resources, 'app.asar.unpacked')
  await mkdir(join(appRoot, 'out'), { recursive: true })
  await writeFile(join(appRoot, 'out', 'package.json'), JSON.stringify({ version: packageVersion }))
  await mkdir(join(resources, 'orcad-template'), { recursive: true })
  await writeFile(join(resources, 'orcad-template', 'orcad-template.json'), '{"schemaVersion":3}')
  const targetRoot = join(profile.userDataPath, 'orcad-artifacts', 'linux-x64-glibc')
  const buildDir = join(targetRoot, PACKAGE_BUILD)
  await mkdir(join(buildDir, 'out', 'cli'), { recursive: true })
  for (const artifact of ORCAD_TARBALL_CORE_ARTIFACTS) {
    await writeFile(
      join(buildDir, artifact),
      artifact === '.runtime-node' ? `${NODE_SHA}\n` : '// package launcher\n'
    )
  }
  const runtime = join(targetRoot, 'runtimes', `node-${NODE_SHA}`, 'bin', 'node')
  await mkdir(join(runtime, '..'), { recursive: true })
  await writeFile(runtime, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} "$@"\n`)
  await chmod(runtime, 0o755)
  // The package's executable answers the serve selection with the build it unpacked.
  const executable = join(resources, '..', 'orca')
  const selection = formatServeRuntimeSelection({
    kind: 'orcad',
    runtime,
    entry: join(buildDir, 'orcad-server.js'),
    version: PACKAGE_BUILD
  })
  await writeFile(executable, `#!/bin/sh\necho '${selection}'\n`)
  await chmod(executable, 0o755)
  vi.stubEnv('ORCA_APP_EXECUTABLE', executable)
  const buildHash = createHash('sha256').update('// package launcher\n').digest('hex').slice(0, 16)
  const select = () =>
    selectSupervisedOrcadBoot({
      appRoot,
      userDataPath: profile.userDataPath,
      conn: profile.conn,
      host: HOST
    })
  return { ...profile, appRoot, buildDir, buildHash, select }
}

describe.skipIf(process.platform === 'win32')(
  'a supervised server whose base is the desktop package',
  () => {
    it('waits when it cannot tell whether a package without a server already took an update', async () => {
      const profile = await createPackageProfile('1.4.290')
      await rm(join(profile.appRoot, '..', 'orcad-template', 'orcad-template.json'))
      const remote = join(profile.userDataPath, '.orca-remote')
      await chmod(remote, 0o600)
      try {
        await expect(profile.select()).resolves.toMatchObject({ kind: 'blocked', retry: true })
      } finally {
        await chmod(remote, 0o700)
      }
    })

    it('waits for a package it cannot read instead of booting it over the active slot', async () => {
      const profile = await createPackageProfile('1.4.290')
      await writeFile(join(profile.appRoot, 'out', 'package.json'), '{')
      await expect(profile.select()).resolves.toMatchObject({
        kind: 'blocked',
        code: 'orcad_boot_base_unreadable',
        retry: true
      })
    })

    it('boots a strictly newer package over the active slot, and the slot otherwise', async () => {
      const newer = await createPackageProfile('1.4.301')
      await expect(newer.select()).resolves.toEqual({ kind: 'base', reason: 'newer-base' })

      const same = await createPackageProfile('1.4.300')
      await expect(same.select()).resolves.toMatchObject({
        kind: 'active',
        slot: { version: ACTIVE }
      })
      vi.stubGlobal('ORCA_SELF_UPDATE_DISABLED', true)
      try {
        await expect(same.select()).resolves.toEqual({ kind: 'base', reason: 'custom-build' })
      } finally {
        vi.unstubAllGlobals()
      }
    })

    it("rolls an unusable first update back to the package's own build, and only to that build", async () => {
      const profile = await createPackageProfile('1.4.290')
      await rm(join(profile.activeDir, 'orcad.js'))
      await profile.writeRecord({
        previous: null,
        previousAppVersion: undefined,
        previousBase: { orcadVersion: PACKAGE_BUILD, buildHash: profile.buildHash }
      })
      await expect(profile.select()).resolves.toEqual({ kind: 'base', reason: 'rolled-back' })

      const replaced = await createPackageProfile('1.4.290')
      await rm(join(replaced.activeDir, 'orcad.js'))
      await replaced.writeRecord({
        previous: null,
        previousAppVersion: undefined,
        previousBase: { orcadVersion: PACKAGE_BUILD, buildHash: 'f'.repeat(16) }
      })
      await expect(replaced.select()).resolves.toMatchObject({ kind: 'blocked', slot: ACTIVE })
    })
  }
)
