# Reading code

`service.ts` keeps one graph for one project. `store.ts` holds it, joins what each file says into
wires, and works out the smallest update. Everything here runs in slices of about 12 ms, in this
thread (tests, browser preview) or in a process of its own (`src/main/analysis`, on the desktop).

| File           | What it does                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------- |
| `typescript/`  | `outline` finds boxes by syntax, `project` is the program, `links` follows calls by type          |
|                | `resolve` finds the file behind an import, `helpers` answers the editor                           |
|                | `given` knows what Nuxt hands to every file without an import                                     |
| `python/`      | `read` finds boxes and names, `links` follows them across files, `scan` needs no parser           |
| `go/`          | the same for Go, by the types it writes down, `systems` knows files for one computer              |
| `java/`        | the same for Java, with overloads, inheritance and what its own lists and maps hold               |
| `swift/`       | the same for Swift: extensions go to their type, labels tell functions apart, a view's            |
|                | `body` is the view's own code. `ready` hides `#if` and words newer than the grammar               |
| `rust/`, `c/`  | described in a `spec.ts`, and read by what's in `common/`. So is every language not named here    |
| `cpp/`         | C++ on top of what `c/` knows. `ready` hides what Qt, Unreal and other macros put in the way      |
| `objc/`        | Objective-C, the same way. The three see each other's code, and what's in a `.h` says whose it is |
| `common/`      | `read` finds boxes, `links` follows names, `steps` and `parts` take code apart, all from          |
|                | a description of the language (`spec`)                                                            |
| `table.ts`     | every language, one line each. `language.ts` says what there is to say about one                  |
| `readers.ts`   | finds `reader.ts` and `grammar.ts` in the folder of each language. The desktop's main             |
|                | program uses `table.ts` too, and must not carry these                                             |
| `languages.ts` | which files count, and in what language they are                                                  |
| `load.ts`      | loads a grammar when a project has a file for it. `tree.ts` is the tree that comes out            |
| `trees.ts`     | every language with a tree behind one shape for the service                                       |
| `web/`         | HTML, CSS, SCSS and Less, without a grammar, and who uses which rule                              |
| `parts/`       | code becomes steps (`model`), steps become named parts (`build`), names become `words`            |
| `areas.ts`     | groups folders                                                                                    |
| `touched.ts`   | which functions a change touched, from two texts, without waiting for anything                    |
| `assets.ts`    | type libraries and grammars, built in as text so nothing extra is packaged. Grammars are packed   |
|                | with gzip by `packaging/packed.ts` (45 MB become 5) and unpacked when one is first needed         |

- Ids: `path#Outer.inner`, `~2` for a repeat, `path#default` for a default export without a name.
- A file's own id is a box only when code at its top is connected to something.
- Wires to types exist only for `extends` and `implements`. Annotations make no wires.
- Swift's grammar is made from the source of `tree-sitter-swift` with `scripts/grammar.mjs`, because the
  package comes without WebAssembly. A grammar is loaded when a project has a file in its language.
- Rust: `Cargo.toml` and the path say what a module is called (`crates.ts`). What's inside a macro is only
  words and brackets to the grammar, so `tokens` in `spec.ts` puts calls together from those.
- C: a function is one box, where it's written. A prototype only makes it visible (`announce`). With several
  of one name, the `Makefile` or `CMakeLists.txt` says which are one program (`build.ts`). `ready.ts` hides
  what the grammar can't follow. A file counts as half written when its brackets don't fit.
- C++: a class is where its body is, a method where it's written, called `Cart::add` when that's another file.
  `Cart cart(owner)` makes a `Cart` in a function and announces a function outside of one. A name in a method is
  looked up in its class first, and when the class builds on one from outside, a name nobody knows is no guess.
  Types of one name in several programs are kept apart by their file.
- Objective-C: a method's name is its whole selector, `addItem:count:`. `@implementation` only adds to its class.
- `ops->open()` leads to every function that is put in that field (`fill`), as `likely`. So do methods that
  an interface or a trait asks for.
- Swift: a struct that is a `View` (or `App`, `Scene`, `Widget`...) and has a `body` is a component. What it
  keeps is a part of it and not a box, except for values that are worked out each time. An extension of a
  type from another file has a box of its own that extends it.
- `likely`: Python by name, or a member of an interface that at most three things implement.
- Scala: `object Cart` beside `class Cart` is the same thing. A class only has the members that are written,
  so `Cart.apply` leads nowhere. What's added with `extension` or an implicit class counts as the type's.
- PowerShell: the grammar has a node for each kind of sign that could stand around a value, and `shape` takes
  them off. `reader` helps it over empty blocks and paths without quotes. Variables ignore capitals, functions don't.
- Files that hand on what they bring in (`source`, `. ./x.ps1`, `require`, `export`) can do that in circles, and
  thousands of them. `handedIn` in `common/links.ts` goes only as far as a name needs it.
- `single.ts` reads Vue and Svelte files: one component per file, its functions inside, `renders` for the
  tags it shows. Everything but the script becomes spaces, and what the markup uses is put behind the end.
- Half-written code keeps the last good reading and sets `problem` on the file.
- Examples, benchmarks and tests get one area each, after the project's own code. In a project too big
  to read whole, `readingOrder` decides what is read first.
- After a change, `project.signatures` says whether anyone else could notice. If not, only that file
  is read again.
- Speed: `BENCH=1 npx vitest run src/core/analysis/speed.test.ts --silent=false`

## Adding a language

You need one new folder and one line in `table.ts`. Nothing else in this folder has to change. Copy `rust/` to
start, and look at `c/` if the language is less tidy.

1. **Id**: `LanguageId` in `shared/contracts/graph.ts` has most names already.
2. **Grammar**: `grammar.ts` loads it from its package (`tree-sitter-*` or `@tree-sitter-grammars/*`, as a
   development package, MIT or the like). Without a `.wasm` in there, add a recipe to
   `scripts/grammar-recipes.mjs` and run `node scripts/grammar.mjs <folder>`. `npm run notices` names it.
3. **`spec.ts`**: first look at the syntax tree of a file that uses every feature, then describe
   - `boxes`: which nodes are functions, types and constants, by kind of node. A rule only says what isn't in
     the fields `name`, `body`, `parameters` and `return_type`. `more` adds to a type (`impl`, `extension`),
     `space` is a namespace with a body, `rest` one for the rest of the file, `inside` is looked through.
     A function in place of a rule does everything itself with `read.box` and `read.announce`.
   - `ex`: what expressions come to. `read.named`, `read.member`, `read.call`, `read.made` and `read.closure`
     make the wires. A rule has to go through everything in its node, once. Nodes without a rule are gone
     through by themselves.
   - `locals`, `scopes`, `params`, `type`, `generics`: names made in a function and what type they have.
   - `imports`, and how they lead to files: `spaceOf` when a file's place gives it a namespace, `locate`
     when imports are paths. `isGlobal` for languages where a function is known everywhere, like C.
   - `wrappers`, `same`, `one`: types and methods of its library that hand on what they hold, so that
     `teas.iter().map(|tea| tea.price())` finds `price`.
   - `common`: names too generic to match on, even if there's only one in the project: `open`, `get`, `run`.
   - `steps`: statements that `common/steps.ts` doesn't know, and calls that need other words.
4. **`index.ts`**: name, endings, settings files, folders its tools make, tests, comment signs. `takes` is for
   files that another language has by their name: a `.h` with a class in it. It imports nothing that reads code.
   **`reader.ts`**: `start: startCommon(spec)`, and in `tree` what the grammar needs help with. Languages that
   see each other's code share a family: `startCommon(spec, 'c')`. The folder's name is the id, and the files are
   found by their names.
5. **`sample.ts`**: a small project. `checklist.test.ts` puts every language through the same tests with it:

   | Test                   | What it wants                                                                   |
   | ---------------------- | ------------------------------------------------------------------------------- |
   | boxes                  | exactly these, with kind, comment, parameters, and the name where it says it is |
   | wires                  | exactly these, one into another file, gone when that file goes and back with it |
   | half written           | a problem on the file, and all boxes and wires stay                             |
   | touched                | the names a change touched, and none for other line ends                        |
   | parts                  | a function in plain words                                                       |
   | anything               | nothing it's given throws or hangs                                              |
   | speed (with `BENCH=1`) | 5,000 files that call each other                                                |

6. **Its own tests** beside `rust.test.ts`: how it finds other files, inheritance, what must not get a wire.
   Then read a real project with it. Look at `problem` on its files and check twenty wires by hand,
   the `likely` ones first.

A missing wire is better than a wrong one. The order names are looked up in is at the top of
`common/links.ts`. If you add a regular expression that
searches a whole file, test it on 4,000 uppercase names in a row.
