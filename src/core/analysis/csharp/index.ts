import type { Language } from '../language';

export const csharp: Language = {
  id: 'csharp',
  title: 'C#',
  endings: ['cs', 'csx'],
  settings: /(^|\/)([^/]+\.csproj|Directory\.Build\.props)$/,
  made: {
    folders: ['TestResults'],
    // What the compiler, Unity and the designers of Windows Forms and databases write by themselves.
    path: /(^|\/)(bin|obj)\/(Debug|Release|x64|x86|ARM64|net\d[^/]*)\/|(^|\/)Library\/(PackageCache|ScriptAssemblies|Bee)\/|(\.g(\.i)?|\.generated|\.[Dd]esigner|ModelSnapshot)\.cs$/,
  },
  tests: /(^|\/)[^/]*\.(\w*Tests?|Specs?)\/|Tests?(Base|Fixture)?\.cs$/,
  setup: /(^|\/)(AssemblyInfo|GlobalUsings|Usings)\.cs$/,
  comments: { line: '//', block: ['/*', '*/'] },
};
