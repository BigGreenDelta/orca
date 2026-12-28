import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { startDaemonJitDelivery } from './daemon-jit-delivery'
import { bunAotRuntimeInstallPath, resolveAvailableBunAotBinary } from './bun-aot-runtime-download'
import { linuxServerSelection } from './linux-server-selection'

it('never uses official runtime downloads in a custom build, including cached ones', async () => {
  const userDataPath = await mkdtemp(join(tmpdir(), 'custom-runtime-'))
  const appVersion = '1.4.323'
  const file = bunAotRuntimeInstallPath(userDataPath, appVersion, 'linux')
  const paths = vi.spyOn(getAppEnvironment(), 'getPath')
  try {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, '', { mode: 0o700 })
    const resolve = () =>
      resolveAvailableBunAotBinary({ userDataPath, appVersion, platform: 'linux' })
    vi.stubGlobal('ORCA_SELF_UPDATE_DISABLED', true)
    startDaemonJitDelivery()
    expect(paths).not.toHaveBeenCalled()
    expect(linuxServerSelection('linux-x64-glibc')).toBe('leave')
    expect(linuxServerSelection('linux-arm64-glibc')).toBe('leave')
    expect(await resolve()).toBeNull()
    vi.stubGlobal('ORCA_SELF_UPDATE_DISABLED', false)
    expect(await resolve()).toEqual({ path: file, bundled: false })
  } finally {
    paths.mockRestore()
    vi.unstubAllGlobals()
    await rm(userDataPath, { recursive: true, force: true })
  }
})
