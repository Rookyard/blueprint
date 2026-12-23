cmake_minimum_required(VERSION 3.15)
project(words CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_executable(words src/main.cpp src/words.cpp)

enable_testing()
add_executable(words_test tests/words_test.cpp src/words.cpp)
target_include_directories(words_test PRIVATE src)
add_test(NAME words COMMAND words_test)
