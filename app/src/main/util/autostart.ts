const quote = (part: string): string =>
  `"${part.replace(/(["`$\\])/g, '\\$1').replace(/%/g, '%%')}"`

/** What a desktop entry starts. */
export const execLine = (exec: string, args: string[]): string =>
  `Exec=${[exec, ...args].map(quote).join(' ')}`

/** The Linux autostart entry (freedesktop). Pure text, the caller writes the file. */
export function desktopEntry(exec: string, args: string[]): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Atrium',
    'Comment=One calm inbox for all your chats and mail',
    execLine(exec, args),
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n')
}
