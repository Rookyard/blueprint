import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { languageOf } from './languages';
import { ready } from './objc/ready';
import { readProject, wiresOf } from './testing';

const kiosk = {
  'Cart.h': `#import <Foundation/Foundation.h>
#import "Item.h"

@class Log;

NS_ASSUME_NONNULL_BEGIN

typedef NS_ENUM(NSInteger, CartState) {
    CartStateOpen,
    CartStatePaid,
};

/// How someone pays.
@protocol Payer <NSObject>
- (BOOL)pay:(NSInteger)amount;
@optional
- (void)didPay;
@end

/**
 * What someone wants to buy.
 */
@interface Cart : NSObject <NSCopying>

@property (nonatomic, copy, readonly) NSArray<Item *> *items;
@property (nonatomic, strong, nullable) Log *log;
@property (nonatomic, assign) CartState state;
@property (nonatomic, copy) void (^onChange)(Cart *cart);

+ (instancetype)cartWithOwner:(NSString *)owner;
- (instancetype)initWithOwner:(NSString *)owner NS_DESIGNATED_INITIALIZER;
- (void)addItem:(Item *)item count:(NSInteger)count;
- (NSInteger)total;
- (BOOL)checkoutWith:(id<Payer>)payer;

@end

NS_ASSUME_NONNULL_END
`,
  'Cart.m': `#import "Cart.h"
#import "Log.h"

static NSInteger const kMost = 20;

static NSInteger withTax(NSInteger amount) { return amount + amount * 19 / 100; }

@interface Cart ()
@property (nonatomic, strong) NSMutableArray<Item *> *stored;
@property (nonatomic, copy) NSString *owner;
- (void)notify;
@end

@implementation Cart

+ (instancetype)cartWithOwner:(NSString *)owner {
    return [[self alloc] initWithOwner:owner];
}

- (instancetype)initWithOwner:(NSString *)owner {
    if (self = [super init]) {
        _owner = [owner copy];
        _stored = [NSMutableArray array];
        _log = [Log shared];
    }
    return self;
}

/// Puts more of it in.
- (void)addItem:(Item *)item count:(NSInteger)count {
    if (self.stored.count >= kMost) {
        @throw [NSException exceptionWithName:@"full" reason:nil userInfo:nil];
    }
    for (NSInteger i = 0; i < count; i++) {
        [self.stored addObject:item];
    }
    [self notify];
}

- (NSInteger)total {
    NSInteger sum = 0;
    for (Item *item in self.stored) {
        sum += [item price];
    }
    return withTax(sum);
}

static void log_it(Cart *cart) { [cart.log write:@"hi"]; }

- (BOOL)checkoutWith:(id<Payer>)payer {
    if (![payer pay:[self total]]) {
        [self.log write:@"no money"];
        return NO;
    }
    self.state = CartStatePaid;
    log_it(self);
    [self.stored enumerateObjectsUsingBlock:^(Item *item, NSUInteger index, BOOL *stop) {
        [item price];
    }];
    return YES;
}

- (void)notify {
    if (self.onChange) self.onChange(self);
    [[NSNotificationCenter defaultCenter] addObserver:self selector:@selector(total) name:@"x" object:nil];
}

- (void)setLog:(Log *)log { _log = log; }

@end
`,
  'Item.h': `#import <Foundation/Foundation.h>
@interface Item : NSObject
@property (nonatomic, copy) NSString *name;
@property (nonatomic) NSInteger cents;
- (NSInteger)price;
@end
`,
  'Item.m': `#import "Item.h"
@implementation Item
- (NSInteger)price { return self.cents; }
@end
`,
  'Log.h': `#import <Foundation/Foundation.h>
@interface Log : NSObject
+ (Log *)shared;
- (void)write:(NSString *)line;
@end
`,
  'Log.m': `#import "Log.h"
@implementation Log
+ (Log *)shared {
    static Log *shared;
    static dispatch_once_t once;
    dispatch_once(&once, ^{ shared = [[Log alloc] init]; });
    return shared;
}
- (void)write:(NSString *)line { NSLog(@"%@", line); }
@end
`,
  'Card.m': `#import "Cart.h"
@interface Card : NSObject <Payer>
@property (nonatomic) NSInteger limit;
@end
@implementation Card
- (BOOL)pay:(NSInteger)amount { return amount < self.limit; }
@end
@implementation NSString (Shout)
- (NSString *)shouted { return [self stringByAppendingString:@"!"]; }
@end
`,
  'main.m': `#import "Cart.h"
#import "Log.h"
int main(int argc, char *argv[]) {
    @autoreleasepool {
        Cart *cart = [Cart cartWithOwner:@"Ada"];
        [cart addItem:[Item new] count:2];
        cart.log = [[Log alloc] init];
        Card *card = [[Card alloc] init];
        [cart checkoutWith:card];
        NSInteger all = cart.total + cart.items.firstObject.price;
        [cart.items[0] price];
    }
    return 0;
}
`,
};
const say = (parts: Part[], depth = 0): string[] =>
  parts.flatMap((part) => [
    `${'  '.repeat(depth)}${part.kind}: ${part.label}`,
    ...say(part.children, depth + 1),
  ]);

describe('Objective-C', () => {
  it('has a box for a class where it is told about, and for a method where it is written', async () => {
    const graph = await readProject(kiosk).service.get();
    const boxes = Object.values(graph.symbols).filter((box) => box.kind !== 'file');
    expect(boxes.map((box) => `${box.kind} ${box.id} ${box.name}`).sort()).toMatchInlineSnapshot(`
      [
        "class Card.m#Card Card",
        "class Cart.h#Cart Cart",
        "class Item.h#Item Item",
        "class Log.h#Log Log",
        "function Cart.m#log_it log_it",
        "function Cart.m#withTax withTax",
        "function main.m#main main",
        "method Card.m#Card.pay: pay:",
        "method Card.m#NSString.shouted NSString.shouted",
        "method Cart.m#Cart.addItem:count: Cart.addItem:count:",
        "method Cart.m#Cart.cartWithOwner: Cart.cartWithOwner:",
        "method Cart.m#Cart.checkoutWith: Cart.checkoutWith:",
        "method Cart.m#Cart.initWithOwner: Cart.initWithOwner:",
        "method Cart.m#Cart.notify Cart.notify",
        "method Cart.m#Cart.setLog: Cart.setLog:",
        "method Cart.m#Cart.total Cart.total",
        "method Item.m#Item.price Item.price",
        "method Log.m#Log.shared Log.shared",
        "method Log.m#Log.write: Log.write:",
        "type Cart.h#CartState CartState",
        "type Cart.h#Payer Payer",
        "value Cart.m#kMost kMost",
      ]
    `);
    expect(Object.values(graph.files).filter((file) => file.problem)).toEqual([]);
    expect(graph.symbols['Cart.m#Cart.addItem:count:']).toMatchObject({
      doc: 'Puts more of it in.',
      signature: '- (void)addItem:(Item *)item count:(NSInteger)count',
      params: [
        { name: 'item', type: 'Item *' },
        { name: 'count', type: 'NSInteger' },
      ],
    });
    expect(graph.symbols['Cart.h#Cart']?.doc).toBe('What someone wants to buy.');
    expect(graph.files['Cart.h']?.packages).toEqual(['Foundation']);
  });

  it('follows messages, properties, blocks, protocols and setters', async () => {
    expect(await wiresOf(kiosk)).toMatchInlineSnapshot(`
      [
        "Card.m#Card extends Cart.h#Payer",
        "Cart.m#Cart.addItem:count: calls Cart.m#Cart.notify",
        "Cart.m#Cart.addItem:count: uses Cart.m#kMost",
        "Cart.m#Cart.cartWithOwner: calls Cart.m#Cart.initWithOwner:",
        "Cart.m#Cart.checkoutWith: calls Card.m#Card.pay: ?",
        "Cart.m#Cart.checkoutWith: calls Cart.m#Cart.total",
        "Cart.m#Cart.checkoutWith: calls Cart.m#log_it",
        "Cart.m#Cart.checkoutWith: calls Item.m#Item.price",
        "Cart.m#Cart.checkoutWith: calls Log.m#Log.write:",
        "Cart.m#Cart.initWithOwner: calls Log.m#Log.shared",
        "Cart.m#Cart.notify uses Cart.m#Cart.total",
        "Cart.m#Cart.total calls Cart.m#withTax",
        "Cart.m#Cart.total calls Item.m#Item.price",
        "Cart.m#log_it calls Log.m#Log.write:",
        "Log.m#Log.shared creates Log.h#Log",
        "main.m#main calls Cart.m#Cart.addItem:count:",
        "main.m#main calls Cart.m#Cart.cartWithOwner:",
        "main.m#main calls Cart.m#Cart.checkoutWith:",
        "main.m#main calls Item.m#Item.price",
        "main.m#main creates Card.m#Card ?",
        "main.m#main creates Item.h#Item",
        "main.m#main creates Log.h#Log",
        "main.m#main uses Cart.m#Cart.setLog:",
        "main.m#main uses Cart.m#Cart.total",
        "main.m#main uses Item.m#Item.price",
      ]
    `);
  });

  it('makes no wire from a message that everybody knows', async () => {
    const wires = await wiresOf({
      'Cart.m':
        '@interface Cart : NSObject\n@end\n@implementation Cart\n- (void)reloadData {}\n- (NSString *)title { return @"a"; }\n@end\n',
      'Use.m': `@implementation Use
- (void)go:(id)any {
  [any reloadData];
  [super title];
  [[UIColor redColor] title];
  [NSArray arrayWithObject:@"x"];
}
@end
`,
    });
    expect(wires).toEqual([]);
  });

  it('reads classes and C++ headers in one project, each as what it is', async () => {
    const wires = await wiresOf({
      'engine.h': '#include <string>\nint engine_start(int gear);\nclass Engine { public: void go(); };\n',
      'engine.cpp':
        '#include "engine.h"\nint engine_start(int gear) { return gear; }\nvoid Engine::go() {}\n',
      'Car.mm': '#import "engine.h"\n@implementation Car\n- (void)drive { engine_start(2); }\n@end\n',
    });
    expect(wires).toEqual(['Car.mm#Car.drive calls engine.cpp#engine_start']);
  });

  it('knows its headers, and leaves files of MATLAB alone', async () => {
    expect(languageOf('a.h', '#import <UIKit/UIKit.h>\n')).toBe('objc');
    expect(languageOf('a.h', '@protocol Payer;\n')).toBe('objc');
    expect(languageOf('a.h', '#include <stdio.h>\n/* @interface */\n')).toBe('c');
    const graph = await readProject({
      'plot.m': "function y = plot(x)\n% it's (one\ny = x';\nend\n",
    }).service.get();
    expect(graph.files['plot.m']?.problem).toBeUndefined();
  });

  it("hides Apple's marks, letter for letter", () => {
    const same = (text: string) => {
      expect(ready(text)).toHaveLength(text.length);
      return ready(text).replace(/ +/g, ' ');
    };
    expect(same('typedef NS_ENUM(NSInteger, Mood) {\n  A,\n};')).toBe('enum Mood {\n A,\n};');
    expect(same('- (void)a API_AVAILABLE(ios(13.0), macos(10.15));')).toBe('- (void)a ;');
    expect(same('NS_ASSUME_NONNULL_BEGIN\n@end')).toBe(' \n@end');
  });

  it('takes methods and classes apart', async () => {
    const { service } = readProject(kiosk);
    const all = async (id: string) => say(await service.parts(id));
    expect(await all('Cart.m#Cart.checkoutWith:')).toMatchInlineSnapshot(`
      [
        "input: Take payer",
        "check: Say no if pay says no",
        "  step: Write "no money"",
        "  output: Say no",
        "step: Set state to cart state paid",
        "step: Log it",
        "step: Run enumerate objects using block",
        "  step: Run price",
        "output: Say yes",
      ]
    `);
    expect(await all('Cart.m#Cart.initWithOwner:')).toMatchInlineSnapshot(`
      [
        "input: Take owner",
        "choice: If self = [super init]",
        "  step: Copy the owner as owner",
        "  step: Set stored",
        "  step: Set log",
        "output: Give back this",
      ]
    `);
    expect(await all('Cart.h#Payer')).toMatchInlineSnapshot(`
      [
        "member: Pay",
      ]
    `);
    expect(await all('Log.m#Log.shared')).toMatchInlineSnapshot(`
      [
        "step: Do it only the first time",
        "output: Give back shared",
      ]
    `);
  });
});
