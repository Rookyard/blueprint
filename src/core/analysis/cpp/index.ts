import type { Language } from '../language';

export const cpp: Language = {
  id: 'cpp',
  title: 'C++',
  endings: ['cpp', 'cc', 'cxx', 'c++', 'hpp', 'hh', 'hxx', 'h++', 'inl', 'ipp', 'tpp', 'cppm', 'ixx', 'ino'],
  // A `.h` belongs to both. What's in it says which it is, unless it's Objective-C's.
  takes: {
    endings: ['h'],
    when: /(?<![\s\S])(?![\s\S]*?^[ \t]*@(?:interface|protocol|class|import)\b)[\s\S]*?(?:^[ \t]*(?:class[ \t]+(?:\w+[ \t]+|\[\[\w+\]\][ \t]*)*\w+[ \t]*(?:final[ \t]*)?(?:[:{;]|\r?$)|(?:inline[ \t]+)?namespace\b[ \t\w:]*(?:\{|\r?$)|template[ \t]*<|(?:public|private|protected|signals)[ \t]*:|using[ \t]+(?:namespace[ \t]+)?[\w:]+[ \t]*[=;]|enum[ \t]+(?:class|struct)\b|struct[ \t]+\w+[ \t]*(?:final[ \t]*)?:[ \t]*\w|#[ \t]*include[ \t]*<\w+>)|\bstd::\w|\bconstexpr[ \t]|\bvirtual[ \t]+[\w~]|\)[ \t]*(?:const[ \t]*)?(?:override|noexcept)\b|\)[ \t]*const[ \t]*[;{]|\boperator[ \t]*[-+*\/%=<>![(])/m,
  },
  made: {
    folders: ['vcpkg_installed', 'Intermediate', 'DerivedDataCache'],
    // Written by Qt, Unreal and protobuf from other files.
    path: /(^|\/)(moc_[^/]+\.cpp|qrc_[^/]+\.cpp|ui_[^/]+\.h)$|\.(generated\.h|gen\.cpp|pb\.(h|cc))$/,
  },
  tests: /(^|\/)(test_[^/]+|[^/]+(_unit|_)?tests?|[^/]*[a-z\d]Tests?)\.(cpp|cc|cxx|hpp|hh|hxx|h)$/,
  joiner: '::',
  comments: { line: '//', block: ['/*', '*/'] },
};
