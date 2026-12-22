# Areas

Where each part of the app lives. Nobody owns a folder: fix the cause wherever it is. Areas use each
other only through the public file, `src/renderer/state` and `src/shared`. `src/shared/contracts` and
`src/core/ports.ts` are promises between them, so add optional fields there and rename nothing.

| Area        | Lives in                                                                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| opening     | `renderer/features/opening`, `renderer/field/Field.ts`, `FieldView.tsx`, `dots.ts`, `renderer/app/Logo.tsx`, `renderer/app/Backdrop.tsx`, `resources/icons`  |
| setup       | `renderer/features/setup`                                                                                                                                    |
| appearance  | `renderer/styles`, `renderer/features/settings`, `renderer/app/motion.ts`, `main/services/settings.ts`                                                       |
| home        | `renderer/features/home`, `renderer/field/town.ts`, `main/services/projects.ts`                                                                              |
| workspace   | `renderer/workspace`, `renderer/app/App.tsx`, `closing.ts`, `phase.ts`, `main/window.ts`, `main/services/app.ts`                                             |
| files       | `core/files`, `main/platform`, `renderer/features/files`                                                                                                     |
| editor      | `renderer/features/editor`                                                                                                                                   |
| analysis    | `core/analysis`, `main/analysis`                                                                                                                             |
| blueprint   | `renderer/features/blueprint`                                                                                                                                |
| notes       | `core/notes`, `renderer/features/notes`                                                                                                                      |
| timeline    | `core/history`, `renderer/features/timeline`                                                                                                                 |
| connections | `core/agents/catalog`, `main/agents`, `renderer/features/agents`                                                                                             |
| own-agent   | `core/agents/drivers`, `src/bridge`                                                                                                                          |
| chat        | `core/agents/service.ts`, `core/agents/swarm`, `renderer/features/chat`                                                                                      |
| watch       | `renderer/features/watch`, `renderer/features/parts`                                                                                                         |
| windows     | `main/terminal`, `renderer/features/terminal`, packaging files, `.github`, `tests/e2e`, `scripts`, `README.md`                                               |
| shared      | everything else: `src/shared`, `core/project.ts`, `core/ports.ts`, `renderer/ui`, `renderer/state`, `src/web`, `main/index.ts`, `main/rpc.ts`, configs, docs |
