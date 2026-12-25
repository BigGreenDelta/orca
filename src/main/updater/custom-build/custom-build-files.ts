import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { writeFileAtomically } from '../../filesystem/atomic-file-publication'
import { isValidVersion } from '../releases/updater-fallback'

const BUILD_STATES = ['requested', 'building', 'needs-you', 'ready', 'failed'] as const
const MAX_MESSAGE_LENGTH = 500

/** What the build pipeline last reported for one official release. */
export type CustomBuildRecord = {
  /** Official release being merged; the finished build reports the same app version. */
  version: string
  state: (typeof BUILD_STATES)[number]
  message?: string
  label?: string
  switchCommand?: string[]
  updatedAtMs: number
}

export type CustomBuildSetupOptions = {
  /** Starts the saved automation that prepares the next build. */
  runCustomBuildAutomation?: (
    automationId: string
  ) => Promise<Pick<AutomationRun, 'status' | 'error'>>
}

export type CustomBuildFiles = ReturnType<typeof createCustomBuildFiles>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

function shortText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim()
    ? value.trim().slice(0, MAX_MESSAGE_LENGTH)
    : undefined
}

export function parseCustomBuildRecord(
  value: unknown,
  updatedAtMs: number
): CustomBuildRecord | null {
  if (!isRecord(value)) {
    return null
  }
  const state = BUILD_STATES.find((known) => known === value.state)
  if (!state || typeof value.version !== 'string' || !isValidVersion(value.version)) {
    return null
  }
  const command: unknown[] = Array.isArray(value.switchCommand) ? value.switchCommand : []
  const switchCommand = command.filter((part) => typeof part === 'string')
  const runnable =
    switchCommand.length > 0 &&
    switchCommand.length === command.length &&
    isAbsolute(switchCommand[0])
  const message = shortText(value.message)
  const label = shortText(value.label)
  return {
    version: value.version,
    // A finished build that names no way to switch to it cannot be offered.
    state: state === 'ready' && !runnable ? 'failed' : state,
    ...(message ? { message } : {}),
    ...(label ? { label } : {}),
    ...(runnable ? { switchCommand } : {}),
    updatedAtMs
  }
}

/** The folder Orca shares with the build pipeline; small files, so synchronous reads keep each decision atomic. */
export function createCustomBuildFiles(dir: string) {
  const statusPath = join(dir, 'status.json')
  const switchErrorPath = join(dir, 'switch-error')
  return {
    dir,
    configPath: join(dir, 'config.json'),
    readAutomationId(): string | null {
      const config = readJson(join(dir, 'config.json'))
      return (isRecord(config) && shortText(config.automationId)) || null
    },
    readRecord(): CustomBuildRecord | null {
      try {
        return parseCustomBuildRecord(readJson(statusPath), statSync(statusPath).mtimeMs)
      } catch {
        return null
      }
    },
    writeRequest(version: string): void {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileAtomically(statusPath, `${JSON.stringify({ version, state: 'requested' })}\n`, {
        mode: 0o600
      })
    },
    clearRequest(): void {
      rmSync(statusPath, { force: true })
    },
    readSwitchError(): string | null {
      try {
        return shortText(readFileSync(switchErrorPath, 'utf8')) ?? null
      } catch {
        return null
      }
    },
    writeSwitchError(message: string): void {
      writeFileSync(switchErrorPath, `${message}\n`, { mode: 0o600 })
    },
    clearSwitchError(): void {
      rmSync(switchErrorPath, { force: true })
    }
  }
}
