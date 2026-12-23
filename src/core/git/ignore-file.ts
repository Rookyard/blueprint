/** The .gitignore a project starts with: only what its own files call for. */
const ALWAYS = ['# Left behind by the system and by editors', '.DS_Store', 'Thumbs.db', '*.log', '*.swp'];
const SECRETS = ['# Keys and passwords stay on this computer', '.env', '.env.*', '!.env.example'];

const KINDS: Array<{ has: RegExp; title: string; lines: string[] }> = [
  {
    has: /(^|\/)(package\.json|deno\.jsonc?|bun\.lockb?)$/,
    title: 'Installed packages and what gets built',
    lines: [
      'node_modules/',
      'dist/',
      'build/',
      'out/',
      'coverage/',
      '.next/',
      '.turbo/',
      '.vite/',
      '*.tsbuildinfo',
    ],
  },
  {
    has: /(\.py|(^|\/)(pyproject\.toml|requirements\.txt))$/,
    title: 'Python',
    lines: [
      '__pycache__/',
      '*.py[cod]',
      '.venv/',
      'venv/',
      '*.egg-info/',
      '.pytest_cache/',
      '.mypy_cache/',
      '.ruff_cache/',
    ],
  },
  { has: /(^|\/)go\.mod$/, title: 'Go', lines: ['*.test', '*.out', '/bin/'] },
  { has: /(^|\/)Cargo\.toml$/, title: 'Rust', lines: ['target/'] },
  {
    has: /(^|\/)(pom\.xml|build\.gradle(\.kts)?)$/,
    title: 'Java and Kotlin',
    lines: ['target/', 'build/', '.gradle/', '*.class'],
  },
  {
    has: /(\.swift|(^|\/)Package\.swift)$/,
    title: 'Swift',
    lines: ['.build/', 'DerivedData/', 'xcuserdata/'],
  },
  {
    has: /(^|\/)pubspec\.yaml$/,
    title: 'Dart and Flutter',
    lines: ['.dart_tool/', 'build/', '.flutter-plugins-dependencies'],
  },
  { has: /(^|\/)mix\.exs$/, title: 'Elixir', lines: ['_build/', 'deps/', '*.ez', 'erl_crash.dump'] },
  { has: /(^|\/)build\.zig$/, title: 'Zig', lines: ['.zig-cache/', 'zig-out/'] },
  { has: /(^|\/)project\.godot$/, title: 'Godot', lines: ['.godot/', '/android/'] },
  { has: /\.(csproj|sln|fsproj)$/, title: '.NET', lines: ['bin/', 'obj/', '.vs/'] },
];

export function ignoreFileFor(files: string[]): string {
  const parts = KINDS.filter((kind) => files.some((file) => kind.has.test(file))).map(({ title, lines }) => [
    `# ${title}`,
    ...lines,
  ]);
  const seen = new Set<string>();
  return `${[...parts, SECRETS, ALWAYS]
    .map((part) =>
      part.filter((line) => line.startsWith('#') || (!seen.has(line) && seen.add(line))).join('\n'),
    )
    .join('\n\n')}\n`;
}
