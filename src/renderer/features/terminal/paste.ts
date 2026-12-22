/**
 * Text from the clipboard, made safe to type into a shell. A web page can put invisible characters in
 * what it lets you copy: one of them ends the shell's "this is only a paste", and what follows runs.
 */
export function cleanPaste(raw: string): string {
  return (
    raw
      .replace(/(?![\t\r\n])\p{Cc}/gu, '')
      // One line with an Enter at the end would run by itself. The person presses Enter.
      .replace(/[\r\n]+$/, '')
  );
}
