import { win32 as pathWin32 } from 'node:path'
import { resolveWindowsShellStartupFamily } from '../../../shared/shell/launch/windows-terminal-shell'
import { isPosixPwshShell, posixPwshCommandArgs } from '../../pty/shell-startup/posix-pwsh'

const START_MARKER = '__ORCA_LOGIN_SHELL_ENV_START__'
const END_MARKER = '__ORCA_LOGIN_SHELL_ENV_END__'

function powerShellEnvironmentDump(values: string): string {
  return (
    `$values = ${values}; [Environment]::GetEnvironmentVariables().GetEnumerator() | ` +
    `ForEach-Object { $values[[string]$_.Key] = [string]$_.Value }; ` +
    `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); ` +
    `[Console]::Write('${START_MARKER}'); ` +
    `[Console]::Write(($values | ConvertTo-Json -Compress)); ` +
    `[Console]::Write('${END_MARKER}')`
  )
}

const POWERSHELL_ENVIRONMENT_DUMP = powerShellEnvironmentDump('@{}')
// Unix env names are case-sensitive, and @{} would merge PATH and Path into one key.
const POSIX_POWERSHELL_ENVIRONMENT_DUMP = powerShellEnvironmentDump(
  '[System.Collections.Generic.Dictionary[string,string]]::new([StringComparer]::Ordinal)'
)

type ShellProbe = { args: string[]; output: 'posix' | 'powershell' }

export function loginShellProbe(shell: string): ShellProbe | null {
  if (process.platform !== 'win32') {
    if (isPosixPwshShell(shell)) {
      // pwsh rejects -ilc.
      return { args: posixPwshCommandArgs(POSIX_POWERSHELL_ENVIRONMENT_DUMP), output: 'powershell' }
    }
    const command =
      `printf '\\0${START_MARKER}\\0'; /usr/bin/env -0; ` + `printf '\\0${END_MARKER}\\0'`
    return { args: ['-ilc', command], output: 'posix' }
  }
  if (resolveWindowsShellStartupFamily(shell) === 'posix') {
    // Git Bash's own env holds MSYS paths (/c/..., TEMP=/tmp); a native child sees the converted values native agents get.
    const encoded = Buffer.from(POWERSHELL_ENVIRONMENT_DUMP, 'utf16le').toString('base64')
    return {
      args: [
        '-ilc',
        `powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand ${encoded}`
      ],
      output: 'powershell'
    }
  }
  const basename = pathWin32.basename(shell).toLowerCase()
  if (basename !== 'powershell.exe' && basename !== 'pwsh.exe') {
    return null
  }
  return { args: ['-NoLogo', '-Command', POWERSHELL_ENVIRONMENT_DUMP], output: 'powershell' }
}

export function parsePosixEnvironment(output: Buffer): NodeJS.ProcessEnv | null {
  const start = output.indexOf(Buffer.from(`\0${START_MARKER}\0`))
  const end = output.indexOf(Buffer.from(`\0${END_MARKER}\0`), start + START_MARKER.length + 2)
  if (start === -1 || end === -1) {
    return null
  }
  const bodyStart = start + START_MARKER.length + 2
  const entries = output.subarray(bodyStart, end).toString('utf8').split('\0')
  const environment: NodeJS.ProcessEnv = {}
  for (const entry of entries) {
    const separator = entry.indexOf('=')
    if (separator > 0) {
      environment[entry.slice(0, separator)] = entry.slice(separator + 1)
    }
  }
  return Object.keys(environment).length > 0 ? environment : null
}

export function parsePowerShellEnvironment(output: Buffer): NodeJS.ProcessEnv | null {
  const text = output.toString('utf8')
  const start = text.indexOf(START_MARKER)
  const end = text.indexOf(END_MARKER, start + START_MARKER.length)
  if (start === -1 || end === -1) {
    return null
  }
  try {
    const parsed = JSON.parse(text.slice(start + START_MARKER.length, end)) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const entries = Object.entries(parsed).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string'
    )
    return entries.length > 0 ? Object.fromEntries(entries) : null
  } catch {
    return null
  }
}
