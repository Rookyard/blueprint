# Areas

Each area owns its folders. Change your own freely. For anything else, use the public file, or make
the smallest additive change and say so in your report. `src/shared/contracts` and `src/core/ports.ts`
belong to everyone: you may add optional fields for your own domain, never rename or remove.

| Area        | Owns                                                                                                                                                         |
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
| lead        | everything else: `src/shared`, `core/project.ts`, `core/ports.ts`, `renderer/ui`, `renderer/state`, `src/web`, `main/index.ts`, `main/rpc.ts`, configs, docs |
