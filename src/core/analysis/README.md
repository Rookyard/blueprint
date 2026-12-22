# Reading code

`service.ts` keeps one graph for one project. `store.ts` holds it, joins what each file says into
wires, and works out the smallest update. Everything here runs in slices of about 12 ms, in this
thread (tests, browser preview) or in a process of its own (`src/main/analysis`, on the desktop).

| File           | What it does                                                                             |
| -------------- | ---------------------------------------------------------------------------------------- |
| `typescript/`  | `outline` finds boxes by syntax, `project` is the program, `links` follows calls by type |
|                | `resolve` finds the file behind an import, `helpers` answers the editor                  |
|                | `given` knows what Nuxt hands to every file without an import                            |
| `python/`      | `read` finds boxes and names, `links` follows them across files, `scan` needs no parser  |
| `go/`          | the same for Go, by the types it writes down, `systems` knows files for one computer     |
| `java/`        | the same for Java, with overloads, inheritance and what its own lists and maps hold      |
| `swift/`       | the same for Swift: extensions go to their type, labels tell functions apart, a view's   |
|                | `body` is the view's own code. `ready` hides `#if` and words newer than the grammar      |
| `trees.ts`     | Python, Go, Java and Swift behind one shape for the service                              |
| `tree.ts`      | runs the parsers for Python, Go, Java and Swift                                          |
| `parts/`       | code becomes steps (`model`), steps become named parts (`build`), names become `words`   |
| `areas.ts`     | groups folders                                                                           |
| `touched.ts`   | which functions a change touched, from two texts, without waiting for anything           |
| `languages.ts` | which files count                                                                        |
| `assets.ts`    | type libraries and grammars, built in as text so nothing extra is packaged               |

- Ids: `path#Outer.inner`, `~2` for a repeat, `path#default` for a default export without a name.
- A file's own id is a box only when code at its top is connected to something.
- Wires to types exist only for `extends` and `implements`. Annotations make no wires.
- Swift's grammar is made from the source of `tree-sitter-swift` with `scripts/swift-grammar.mjs`, because
  the package comes without WebAssembly. A grammar is loaded when a project has a file in its language.
- Swift: a struct that is a `View` (or `App`, `Scene`, `Widget`...) and has a `body` is a component. What it
  keeps is a part of it and not a box, except for values that are worked out each time. An extension of a
  type from another file has a box of its own that extends it.
- `likely`: Python by name, or a member of an interface that at most three things implement.
- `single.ts` reads Vue and Svelte files: one component per file, its functions inside, `renders` for the
  tags it shows. Everything but the script becomes spaces, and what the markup uses is put behind the end.
- Half-written code keeps the last good reading and sets `problem` on the file.
- Examples, benchmarks and tests get one area each, after the project's own code. In a project too big
  to read whole, `readingOrder` decides what is read first.
- After a change, `project.signatures` says whether anyone else could notice. If not, only that file
  is read again.
- Speed: `BENCH=1 npx vitest run src/core/analysis/speed.test.ts --silent=false`
