import { describe, expect, it } from 'vitest';
import { programTitle } from './titles';

describe('tab titles', () => {
  it.each([
    'C:\\Program Files\\PowerShell\\7\\pwsh.exe',
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    'C:\\Windows\\System32\\cmd.exe',
    'Administrator: Command Prompt',
    'Administrator: C:\\Windows\\System32\\cmd.exe',
    'Windows PowerShell',
    'PowerShell 7.5.2',
    'PowerShell',
    'MINGW64:/c/Users/sam/code',
    'sam@laptop: ~/code/kettle',
    '~/code/kettle',
    '/home/sam',
    'bash',
    '',
    '   ',
  ])('keeps the shell name for %j', (raw) => {
    expect(programTitle(raw)).toBeNull();
  });

  it.each([
    ['npm run dev', 'npm run dev'],
    ['C:\\Windows\\System32\\cmd.exe - npm run dev', 'npm run dev'],
    ['Administrator: C:\\Windows\\System32\\cmd.exe - vite', 'vite'],
    ['vim notes.md', 'vim notes.md'],
  ])('shows what runs for %j', (raw, shown) => {
    expect(programTitle(raw)).toBe(shown);
  });
});
