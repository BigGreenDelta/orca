import { StringDecoder } from 'node:string_decoder'
import { windowsDiscovery } from '../worker-thread-child-process/windows-discovery'
import {
  needsPosixPaneShellResolution,
  resolvePosixPaneShellPathBy
} from '../pty/shell-startup/posix-pwsh'
import { parseCapturedPath, SHELL_PATH_DELIMITER, shellPathProbe } from './shell-path-probe'
import { bindShellProbeLifetime, spawnShellProbe } from './shell-probe-lifetime'
import type { HydrationResult } from './hydrate-shell-path'

// Losing transport says nothing about the configured shell. Retry it on the next read.
export const workerFailure: HydrationResult = {
  segments: [],
  ok: false,
  failureReason: 'spawn_error'
}

export async function readShellProbePath(
  shell: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number
): Promise<HydrationResult> {
  const deadline = Date.now() + timeoutMs
  const program = needsPosixPaneShellResolution(shell)
    ? await resolvePosixPaneShellPathBy(shell, env.PATH ?? '', deadline)
    : shell
  if (program === null) {
    return { segments: [], ok: false, failureReason: 'timeout' }
  }
  return new Promise<HydrationResult>((resolve) => {
    const probe = shellPathProbe(shell)
    const decoder = new StringDecoder('utf8')
    let stdout = ''

    let child: ReturnType<typeof spawnShellProbe>
    try {
      child = spawnShellProbe(program, probe.args, env, probe.detached, true)
    } catch {
      // Synchronous spawn failure (for example Store pwsh EPERM) must reach fallback selection.
      resolve(windowsDiscovery ? workerFailure : { ...workerFailure })
      return
    }
    const lifetime = bindShellProbeLifetime(child)

    let settled = false
    const cleanup = (): void => {
      clearTimeout(timer)
      child.stdout?.off('data', onStdoutData)
      child.off('error', onError)
      child.off('close', onClose)
      lifetime.release()
    }
    const finish = (result: HydrationResult): void => {
      cleanup()
      resolve(result)
    }

    const timer = setTimeout(
      () => {
        if (settled) {
          lifetime.kill()
          cleanup()
          return
        }
        // Bound slow rc setup so agent discovery can fall back rather than wait forever.
        lifetime.kill()
        finish(
          windowsDiscovery && !child.pid
            ? workerFailure
            : { segments: [], ok: false, failureReason: 'timeout' }
        )
      },
      Math.max(0, deadline - Date.now())
    )

    const onStdoutData = (chunk: Buffer): void => {
      // Read on once settled: closing the pipe would end programs that write to it.
      if (settled) {
        return
      }
      const unseen = Math.max(0, stdout.length - SHELL_PATH_DELIMITER.length)
      stdout += decoder.write(chunk)
      // Parse only once a delimiter arrives: a long banner would be scanned again for every chunk.
      if (process.platform === 'win32' || !stdout.includes(SHELL_PATH_DELIMITER, unseen)) {
        return
      }
      const segments = parseCapturedPath(stdout, probe.pathDelimiter)
      if (segments.length > 0) {
        // Programs the rc started can hold the pipe; the time limit still ends those left by then.
        settled = true
        timer.unref()
        lifetime.unref()
        resolve({ segments, ok: true, failureReason: 'none' })
      }
    }

    const onError = (error: Error): void => {
      finish(windowsDiscovery?.abandoned(error) ? workerFailure : { ...workerFailure })
    }

    const onClose = (): void => {
      stdout += decoder.end()
      const segments = parseCapturedPath(stdout, probe.pathDelimiter)
      if (segments.length === 0) {
        finish({ segments: [], ok: false, failureReason: 'empty_path' })
        return
      }
      finish({ segments, ok: true, failureReason: 'none' })
    }

    child.stdout?.on('data', onStdoutData)
    child.on('error', onError)
    child.on('close', onClose)
  })
}
