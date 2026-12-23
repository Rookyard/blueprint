cmake_minimum_required(VERSION 3.15)
project(words C)

set(CMAKE_C_STANDARD 11)

add_executable(words src/main.c src/words.c)

enable_testing()
add_executable(words_test tests/words_test.c src/words.c)
target_include_directories(words_test PRIVATE src)
add_test(NAME words COMMAND words_test)
