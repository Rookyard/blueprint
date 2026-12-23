# __title__

A command-line program that counts words. It needs a JDK, 17 or newer, and Gradle.

- `gradle run` runs it. The first time, it also downloads Kotlin. `gradle run --args="your own words"` counts those.
- `gradle test` runs the test.

`Words.kt` does the counting, `Main.kt` prints it. Both are in `src/main/kotlin`.
