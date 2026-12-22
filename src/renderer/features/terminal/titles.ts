/** What to call a terminal's tab, from the title its shell and programs set. */

/**
 * Shells announce themselves and their folder. Programs announce what they're doing, which is worth
 * showing: `npm run dev`, `vim notes.md`. Null means "nothing worth more than the shell's name".
 */
export function programTitle(raw: string): string | null {
  const title = raw
    .replace(/^(Administrator|Administrador|Administrateur):\s*/i, '')
    // Command Prompt puts its own path in front: `C:\Windows\System32\cmd.exe - npm run dev`.
    .replace(/^[a-z]:\\[^|]*?\.exe\s+-\s+/i, '')
    .trim();
  if (!title || title.length > 120) return null;
  if (
    /^(windows )?powershell(\s7\S*)?(\s\(x86\))?$|^command prompt$|^(cmd|pwsh|bash|zsh|fish|sh)(\.exe)?$/i.test(
      title,
    )
  ) {
    return null;
  }
  // A path, to a program or a folder: `C:\Program Files\...\pwsh.exe`, `/c/Users/sam`, `~/code`.
  if (/^("?[a-z]:[\\/]|[\\/~])/i.test(title) && !/\s/.test(title.replace(/program files( \(x86\))?/i, '')))
    return null;
  if (/^[a-z]:\\.*\.exe"?$/i.test(title)) return null;
  // Git Bash: `MINGW64:/c/Users/sam`. Linux: `sam@laptop: ~/code`.
  if (/^(MINGW|MSYS|UCRT|CLANG)\w*:/i.test(title) || /^[\w.-]+@[\w.-]+:/.test(title)) return null;
  return title;
}
