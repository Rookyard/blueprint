# __title__

A command-line program that counts words. It needs a C++ compiler and CMake 3.15 or newer.

1. `cmake -B build` sets up the build folder. You only need to do this once.
2. `cmake --build build` builds it.
3. `build/words` runs it, on Windows often `build\Debug\words`. Add your own words to the end to count those instead.
4. `ctest --test-dir build -C Debug` runs the test.

`src/words.cpp` does the counting, `src/main.cpp` prints it.
