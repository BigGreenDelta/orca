import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { watchDirectoryEntries } from '../../filesystem/directory-entry-watch'
import { durableWriteTempPath, writeFileDurable } from '../../filesystem/durable-file-write'
import { isValidVersion } from '../releases/updater-fallback'

const BUILD_STATES = ['requested', 'building', 'needs-you', 'ready', 'failed'] as const
const MAX_MESSAGE_LENGTH = 500
const STATUS_FILE = 'status.json'
const SWITCH_ERROR_FILE = 'switch-error'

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

async function readText(path: string): Promise<string | null> {
  return readFile(path, 'utf8').catch(() => null)
}

function parseJson(text: string | null): unknown {
  try {
    return text === null ? null : JSON.parse(text)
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

/** The folder Orca shares with the build pipeline. */
export function createCustomBuildFiles(dir: string) {
  const configPath = join(dir, 'config.json')
  const statusPath = join(dir, STATUS_FILE)
  const switchErrorPath = join(dir, SWITCH_ERROR_FILE)
  const write = (path: string, text: string): Promise<void> =>
    writeFileDurable(durableWriteTempPath(path), path, text, 0o600)
  return {
    dir,
    configPath,
    async readAutomationId(): Promise<string | null> {
      const config = parseJson(await readText(configPath))
      return (isRecord(config) && shortText(config.automationId)) || null
    },
    async read(): Promise<{ record: CustomBuildRecord | null; switchError: string | null }> {
      const [status, info, switchError] = await Promise.all([
        readText(statusPath),
        stat(statusPath).catch(() => null),
        readText(switchErrorPath)
      ])
      return {
        record: info && parseCustomBuildRecord(parseJson(status), info.mtimeMs),
        switchError: shortText(switchError) ?? null
      }
    },
    writeRequest: (version: string) =>
      write(statusPath, `${JSON.stringify({ version, state: 'requested' })}\n`),
    clearRequest: () => rm(statusPath, { force: true }),
    writeSwitchError: (message: string) => write(switchErrorPath, `${message}\n`),
    clearSwitchError: () => rm(switchErrorPath, { force: true }),
    async watch(onChange: () => void): Promise<void> {
      await mkdir(dir, { recursive: true, mode: 0o700 })
      // Without a watch, focusing the window and every click still read the files again.
      watchDirectoryEntries(dir, [STATUS_FILE, SWITCH_ERROR_FILE], onChange, () => {})
    }
  }
}
