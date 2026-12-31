import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

/** What nsExec and cmd run in the installer, one line each. */
const commands = readFileSync(join(process.cwd(), 'build/installer.nsh'), 'utf8')
  .split('\n')
  .filter((line) => line.includes('nsExec::'))

it('starts the programs of Windows by their full paths', () => {
  expect(commands).toHaveLength(2)
  for (const line of commands) {
    expect(line).toContain('"$CmdPath" /S /C ""$SYSDIR\\')
    // Each part of a pipe names its folder too.
    for (const part of line.split(' | ').slice(1)) expect(part).toMatch(/^"\$SYSDIR\\/)
    // The outer quotes, which cmd takes off.
    expect(line.trimEnd()).toMatch(/""`$/)
  }
})
