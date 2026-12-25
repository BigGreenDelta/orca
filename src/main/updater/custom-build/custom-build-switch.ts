import { join } from 'node:path'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { envWithoutAppImageRuntime } from '../../pty/shell-startup/appimage-terminal-env'
import { translateMain } from '../../i18n/main-i18n'

/** Exit code of a switch that finished but could not open the new build. */
const SWITCHED_BUT_NOT_OPENED = 3

// Set by the running Orca, so neither the switch command nor the next Orca may inherit them.
const RUNNING_APP_ENV = /^(?:ORCA_|ELECTRON_|CHROME_)\w*$/

function quoteCommand(command: readonly string[]): string {
  return command.map(quotePosixShell).join(' ')
}

/** Drops what this Orca added to the environment, including paths into its AppImage mount. */
function restoredEnvironment(env: NodeJS.ProcessEnv): string[] {
  const clean = envWithoutAppImageRuntime(env)
  return Object.keys(env)
    .filter((name) => /^[A-Za-z_]\w*$/.test(name))
    .flatMap((name) => {
      if (RUNNING_APP_ENV.test(name) || !Object.hasOwn(clean, name)) {
        return [`unset ${name}`]
      }
      return clean[name] === env[name] ? [] : [`export ${name}=${quotePosixShell(clean[name])}`]
    })
}

/**
 * Shell script that takes over once this Orca has fully exited. It stays the parent of the switch
 * command, and it either ends in a new Orca, reopens this one, or leaves a desktop notification.
 */
export function customBuildSwitchScript(options: {
  dir: string
  switchCommand: readonly string[]
  reopenCommand: readonly string[]
  env: NodeJS.ProcessEnv
}): string {
  const { dir, switchCommand, reopenCommand, env } = options
  const notOpened = translateMain(
    'updates.customBuild.switchedNotOpened',
    'The new build is in place, but it did not open. Start Orca from the application menu.'
  )
  const notSwitched = translateMain(
    'updates.customBuild.notSwitched',
    'Could not switch to the new build. Your previous Orca is opening again.'
  )
  return [
    `log=${quotePosixShell(join(dir, 'switch.log'))}`,
    `failure=${quotePosixShell(join(dir, 'switch-error'))}`,
    ...restoredEnvironment(env),
    'cd /',
    'rm -f "$failure"',
    'tell() { notify-send -u critical -a Orca Orca "$1" >/dev/null 2>&1 || :; }',
    `${quoteCommand(switchCommand)} >"$log" 2>&1 </dev/null`,
    'code=$?',
    '[ "$code" -eq 0 ] && exit 0',
    `if [ "$code" -eq ${SWITCHED_BUT_NOT_OPENED} ]; then`,
    `  tell ${quotePosixShell(notOpened)}`,
    '  exit 0',
    'fi',
    'reason=$(tail -n 20 "$log" 2>/dev/null | grep -v "^[[:space:]]*$" | tail -n 1)',
    'printf "%s\\n" "${reason:-exit code $code}" >"$failure"',
    `tell ${quotePosixShell(notSwitched)}`,
    `exec ${quoteCommand(reopenCommand)}`
  ].join('\n')
}
