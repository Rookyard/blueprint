import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'main.m': `#import "Shelf.h"

int main(void) {
  Shelf *shelf = [[Shelf alloc] init];
  [shelf addTins:3 fresh:YES];
  return 0;
}
`,
    'Shelf.h': `#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN
/// Where the teas stand. There can be many.
@interface Shelf : NSObject
@property (nonatomic, readonly) NSInteger count;
- (NSInteger)addTins:(NSInteger)tins fresh:(BOOL)fresh;
@end
NS_ASSUME_NONNULL_END
`,
    'Shelf.m': `#import "Shelf.h"

static NSInteger most(void) { return 20; }

@implementation Shelf

/// Puts more on it.
- (NSInteger)addTins:(NSInteger)tins fresh:(BOOL)fresh {
  if (self.count > most()) {
    return 0;
  }
  _count += tins;
  return self.count;
}

@end
`,
  },
  boxes: {
    'main.m#main': { kind: 'function' },
    'Shelf.h#Shelf': {
      kind: 'class',
      doc: 'Where the teas stand.',
      signature: '@interface Shelf : NSObject',
    },
    'Shelf.m#most': { kind: 'function', exported: false },
    'Shelf.m#Shelf.addTins:fresh:': {
      kind: 'method',
      name: 'Shelf.addTins:fresh:',
      doc: 'Puts more on it.',
      returns: 'NSInteger',
      params: [
        { name: 'tins', type: 'NSInteger' },
        { name: 'fresh', type: 'BOOL' },
      ],
      signature: '- (NSInteger)addTins:(NSInteger)tins fresh:(BOOL)fresh',
    },
  },
  wires: [
    'main.m#main creates Shelf.h#Shelf',
    'main.m#main calls Shelf.m#Shelf.addTins:fresh:',
    'Shelf.m#Shelf.addTins:fresh: calls Shelf.m#most',
  ],
  edit: { path: 'Shelf.m', from: 'return 20', to: 'return 30', touched: ['most'] },
  half: { path: 'Shelf.m', from: 'if (self.count > most()) {', to: 'if (self.count > (' },
  parts: {
    id: 'Shelf.m#Shelf.addTins:fresh:',
    are: [
      'input: Take tins and fresh',
      'check: Give back 0 if count is more than most',
      'step: Add tins to count',
      'output: Give back count',
    ],
  },
  many: (i, others) => ({
    path: `src/part${i % 40}/File${i}.${i % 2 ? 'm' : 'h'}`,
    text:
      i % 2 === 0
        ? `#import <Foundation/Foundation.h>\n/// Thing number ${i}.\n@interface Thing${i} : NSObject\n@property (nonatomic) NSInteger count;\n@property (nonatomic, copy) NSArray<NSString *> *names;\n- (NSInteger)grow${i}By:(NSInteger)by;\n+ (instancetype)make:(NSInteger)count;\n@end\n`
        : `#import "File${i - 1}.h"\n${others.map((n) => `#import "File${n - (n % 2)}.h"`).join('\n')}
@implementation Thing${i - 1}
+ (instancetype)make:(NSInteger)count {
  if (count > 3) return nil;
  ${others.map((n) => `[[Thing${n - (n % 2)} make:count + 1] grow${n - (n % 2)}By:2];`).join('\n  ')}
  return [[Thing${i - 1} alloc] init];
}
- (NSInteger)grow${i - 1}By:(NSInteger)by {
  for (NSString *name in self.names) NSLog(@"%@", name);
  self.count += by;
  return self.count;
}
@end
`,
  }),
};
