import type { Language } from '../language';

export const powershell: Language = {
  id: 'powershell',
  title: 'PowerShell',
  endings: ['ps1', 'psm1'],
  tests: /\.tests?\.ps1$/i,
  comments: { line: '#', block: ['<#', '#>'] },
};
