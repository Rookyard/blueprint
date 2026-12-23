# __title__

A command-line program that counts words. It needs a JDK, 17 or newer, and nothing else.

1. `javac -d out src/*.java test/*.java` builds it.
2. `java -cp out Main` runs it. Words you add behind it are counted.
3. `java -cp out WordsTest` runs the test.

`src/Words.java` does the counting, `src/Main.java` prints it.
