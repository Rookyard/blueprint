import type { Language } from '../language';

export const elixir: Language = {
  id: 'elixir',
  title: 'Elixir',
  endings: ['ex', 'exs'],
  settings: /(^|\/)mix\.exs$/,
  made: { folders: ['_build', '.elixir_ls', '.lexical'], path: /(^|\/)deps\/[^/]+\/(lib|src|mix\.exs)/ },
  tests: /_test\.exs$|(^|\/)test_helper\.exs$/,
  setup: /(^|\/)(mix|\.formatter|\.credo|config\/\w+)\.exs$/,
  comments: { line: '#' },
};
