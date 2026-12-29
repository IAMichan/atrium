/** Where Claude Code is, how it is started and what it says. Pure, no electron imports. */
import { posix, win32 } from 'node:path'

type Env = Record<string, string | undefined>

/**
 * Where the program can be, best first. An app that is not started from a terminal often misses the
 * folders of the person in its PATH, so the usual ones are in the list too. On Windows npm only puts
 * a script in the PATH; that needs a shell to start, so this finds the program behind it.
 */
export function claudePlaces(platform: string, env: Env, home: string): string[] {
  const windows = platform === 'win32'
  const { join, isAbsolute } = windows ? win32 : posix
  const path = (windows ? (env.Path ?? env.PATH) : env.PATH) ?? ''
  const inPath = path
    .split(windows ? ';' : ':')
    .map((dir) => dir.trim().replace(/^"(.*)"$/, '$1'))
    // A folder such as "." would be whatever folder Atrium was started in.
    .filter((dir) => isAbsolute(dir))
  const usual = windows
    ? [join(home, '.local', 'bin'), ...(env.APPDATA ? [join(env.APPDATA, 'npm')] : [])]
    : [
        join(home, '.local', 'bin'),
        join(home, '.claude', 'local'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
        join(home, '.npm-global', 'bin'),
        join(home, '.volta', 'bin'),
        join(home, '.bun', 'bin'),
      ]
  const npm = ['node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe']
  const places = [...inPath, ...usual].flatMap((dir) =>
    windows ? [join(dir, 'claude.exe'), join(dir, ...npm)] : [join(dir, 'claude')],
  )
  return [...new Set(places)]
}

export const CLAUDE_MODELS = ['haiku', 'sonnet', 'opus'] as const
export type ClaudeModel = (typeof CLAUDE_MODELS)[number]

export const isClaudeModel = (value: unknown): value is ClaudeModel =>
  (CLAUDE_MODELS as readonly unknown[]).includes(value)

/**
 * One question and one answer: no tools, no settings, hooks, servers or notes of the person, and
 * nothing kept. What people wrote goes in over stdin, so it is not in the list of processes.
 */
export const claudeArgs = (model: ClaudeModel, instruction: string): string[] => [
  '--print',
  '--model',
  model,
  '--effort',
  'low',
  '--tools',
  '',
  '--safe-mode',
  '--restricted',
  '--strict-mcp-config',
  '--disable-slash-commands',
  '--no-session-persistence',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--verbose',
  '--system-prompt',
  instruction,
]

export const claudeQuestion = (text: string): string =>
  `${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`

/** The last result in what Claude Code printed, one JSON object per line. */
export function readClaude(output: string): { text: string; failed: boolean } | null {
  let found: { text: string; failed: boolean } | null = null
  for (const line of output.split('\n')) {
    if (!line.includes('"result"')) continue
    try {
      const said = JSON.parse(line) as { type?: unknown; result?: unknown; is_error?: unknown }
      if (said.type !== 'result') continue
      found = {
        text: typeof said.result === 'string' ? said.result.trim() : '',
        failed: said.is_error !== false,
      }
    } catch {
      // Not a line of its own protocol.
    }
  }
  return found
}

/** What `claude auth status` says. The address and organisation in it are not used. */
export function readClaudeStatus(output: string): { signedIn: boolean; plan: string } {
  try {
    const said = JSON.parse(output) as { loggedIn?: unknown; subscriptionType?: unknown }
    const plan = typeof said.subscriptionType === 'string' ? said.subscriptionType : ''
    return { signedIn: said.loggedIn === true, plan: /^[a-z_]{1,20}$/i.test(plan) ? plan : '' }
  } catch {
    return { signedIn: false, plan: '' }
  }
}

/** A readable reason for a question that failed. */
export function claudeProblem(said: string): string {
  if (/unknown option/i.test(said))
    return 'This version of Claude Code is too old for Atrium. Update it and try again.'
  if (/log ?in|logged out|authenticat|oauth|api key|401/i.test(said))
    return 'Claude Code is not signed in. Run “claude auth login” in a terminal and try again.'
  if (/limit|429|quota|credit/i.test(said))
    return 'You reached a limit of your Claude plan. Try again later.'
  return 'Claude Code could not answer. Try again in a moment.'
}
