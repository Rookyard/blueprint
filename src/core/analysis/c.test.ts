import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { isHalfWritten, withoutElse } from './c/ready';
import { readProject, wiresOf } from './testing';

const shop = {
  Makefile:
    'CFLAGS = -Iinclude -Wall\nOBJS = src/main.o src/cart.o src/log.o src/port_linux.o\nshop: $(OBJS)\n\tcc -o shop $(OBJS)\n',
  'include/shop/cart.h': `#ifndef SHOP_CART_H
#define SHOP_CART_H
#include <stddef.h>
#ifdef __cplusplus
extern "C" {
#endif

#define CART_MAX 20
#define cart_each(cart, i) for (size_t i = 0; i < cart_size(cart); i++)

struct item {
	const char *name;
	int price;
};
typedef struct cart cart_t;

cart_t *cart_new(const char *owner);
int cart_add(cart_t *cart, struct item item);
size_t cart_size(const cart_t *cart);
void cart_free(cart_t *cart);
int missing(void);

static inline int item_price(const struct item *item) { return item->price; }

#ifdef __cplusplus
}
#endif
#endif
`,
  'include/shop/ops.h': `#pragma once
#include "cart.h"
/** How someone pays. */
struct pay_ops {
	const char *name;
	int (*pay)(cart_t *cart, int amount);
	void (*close)(void);
};
extern const struct pay_ops card_ops;
extern int verbose;
`,
  'src/cart.c': `#include "shop/cart.h"
#include <stdlib.h>
#include "log.h"

struct cart {
	const char *owner;
	struct item items[CART_MAX];
	size_t count;
};

static int is_full(const cart_t *cart) { return cart->count >= CART_MAX; }

/*
 * Makes a cart. Whoever asks for it gives it back.
 */
SHOP_API cart_t *
cart_new(const char *owner)
{
	cart_t *cart = calloc(1, sizeof(*cart));
	if (!cart)
		return NULL;
	cart->owner = owner;
	return cart;
}

int cart_add(cart_t *cart, struct item item)
{
	if (is_full(cart)) {
		log_line("full");
		return -1;
	}
	cart->items[cart->count++] = item;
	return item_price(&item);
}

size_t cart_size(const cart_t *cart) { return cart->count; }
void cart_free(cart_t *cart) { free(cart); }
`,
  'src/log.h': 'void log_line(const char *line);\n#define LOG(x) log_line(x)\n',
  'src/log.c': `#include <stdio.h>
#include "log.h"
int verbose = 0;
static void emit(const char *line) { puts(line); }
void log_line(line)
	const char *line;
{
	if (verbose) emit(line);
}
`,
  'src/card.c': `#include "shop/ops.h"
static int card_pay(cart_t *cart, int amount) { return cart_size(cart) > 0 && amount < 100; }
static void card_close(void) {}
const struct pay_ops card_ops = {
	.name = "card",
	.pay = card_pay,
	.close = card_close,
};
`,
  'src/main.c': `#include <stdio.h>
#include <curl/curl.h>
#include "shop/cart.h"
#include "shop/ops.h"
#include "log.h"
#include "port.h"

typedef int (*command_fn)(cart_t *cart);
struct command { const char *name; command_fn run; };

static int cmd_list(cart_t *cart)
{
	cart_each(cart, i) { LOG("item"); }
	return 0;
}
static int cmd_pay(cart_t *cart) { const struct pay_ops *ops = &card_ops; return ops->pay(cart, 10); }

static const struct command commands[] = {
	{ "list", cmd_list },
	{ "pay", cmd_pay },
};

static void at_end(int signal) { (void)signal; }

int main(int argc, char **argv)
{
	cart_t *cart = cart_new(argv[1]);
	port_open();
	signal(2, at_end);
	missing();
	for (int i = 0; i < 2; i++) {
		if (commands[i].run(cart) != 0)
			goto out;
	}
	card_ops.close();
out:
	cart_free(cart);
	return 0;
}
`,
  'src/port.h': 'int port_open(void);\n',
  'src/port_linux.c': '#include "port.h"\nint port_open(void) { return 1; }\n',
  'src/port_win.c': '#include "port.h"\nint port_open(void) { return 2; }\n',
};

describe('C', () => {
  it('has one box for a function, where it is written', async () => {
    const graph = await readProject(shop).service.get();
    const boxes = Object.values(graph.symbols).filter((s) => /cart/.test(s.path) && s.kind !== 'file');
    expect(boxes.map((s) => `${s.kind} ${s.id}`)).toEqual([
      'class src/cart.c#cart',
      'function src/cart.c#is_full',
      'function src/cart.c#cart_new',
      'function src/cart.c#cart_add',
      'function src/cart.c#cart_size',
      'function src/cart.c#cart_free',
      'function include/shop/cart.h#cart_each',
      'class include/shop/cart.h#item',
      'function include/shop/cart.h#item_price',
    ]);
    expect(graph.symbols['src/cart.c#cart_new']).toMatchObject({
      doc: 'Makes a cart.',
      params: [{ name: 'owner', type: 'const char *' }],
      exported: true,
    });
    expect(graph.symbols['src/log.c#log_line']?.params).toEqual([{ name: 'line', type: 'char *' }]);
    expect(graph.symbols['src/cart.c#is_full']?.exported).toBe(false);
    expect(Object.values(graph.files).filter((file) => file.problem)).toEqual([]);
    expect(graph.files['src/main.c']?.packages).toEqual(['curl']);
  });

  it('follows calls through headers, macros and structs of functions', async () => {
    expect(await wiresOf(shop)).toEqual([
      'include/shop/cart.h#cart_each calls src/cart.c#cart_size',
      'src/card.c#card_ops uses src/card.c#card_close',
      'src/card.c#card_ops uses src/card.c#card_pay',
      'src/card.c#card_pay calls src/cart.c#cart_size',
      'src/cart.c#cart_add calls include/shop/cart.h#item_price',
      'src/cart.c#cart_add calls src/cart.c#is_full',
      'src/cart.c#cart_add calls src/log.c#log_line',
      'src/log.c#log_line calls src/log.c#emit',
      'src/log.c#log_line uses src/log.c#verbose',
      'src/log.h#LOG calls src/log.c#log_line',
      'src/main.c#cmd_list calls include/shop/cart.h#cart_each',
      'src/main.c#cmd_list calls src/log.h#LOG',
      'src/main.c#cmd_pay calls src/card.c#card_pay ?',
      'src/main.c#cmd_pay uses src/card.c#card_ops',
      'src/main.c#commands uses src/main.c#cmd_list',
      'src/main.c#commands uses src/main.c#cmd_pay',
      'src/main.c#main calls src/card.c#card_close ?',
      'src/main.c#main calls src/cart.c#cart_free',
      'src/main.c#main calls src/cart.c#cart_new',
      'src/main.c#main calls src/main.c#cmd_list ?',
      'src/main.c#main calls src/main.c#cmd_pay ?',
      // The Makefile says which of the two is in there.
      'src/main.c#main calls src/port_linux.c#port_open',
      'src/main.c#main uses src/card.c#card_ops',
      'src/main.c#main uses src/main.c#at_end',
      'src/main.c#main uses src/main.c#commands',
    ]);
  });

  it('keeps functions apart that only their own file sees, and guesses nothing among several', async () => {
    const wires = await wiresOf({
      'a.c': 'static int helper(void) { return 1; }\nint a(void) { return helper(); }\n',
      'b.c': 'static int helper(void) { return 2; }\nint b(void) { return helper(); }\n',
      'x/c.c': 'int c(void) { return helper() + shared() + render(); }\n',
      'y/d.c': 'int shared(void) { return 1; }\nint render(void) { return 1; }\n',
      'z/e.c': 'int render(void) { return 1; }\n',
    });
    expect(wires).toEqual([
      'a.c#a calls a.c#helper',
      'b.c#b calls b.c#helper',
      'x/c.c#c calls y/d.c#shared ?',
    ]);
  });

  it('reads both sides of an #ifdef, tests made by macros and structs without a name', async () => {
    const project = readProject({
      'a.c': `#ifdef _WIN32
static int port(void) { return 1; }
#else
static int port(void) { return 2; }
#endif
typedef struct { int (*go)(void); struct { int x; }; int y; } thing;
enum color { RED, GREEN };
int use(thing *t) {
#ifdef DEEP
	if (t->x) {
#else
	if (t->y) {
#endif
		return port();
	}
	return t->go();
}
TEST(things, are_used) { thing t = { .go = port }; ASSERT(use(&t)); }
`,
    });
    expect(await project.boxes()).toEqual([
      'function a.c#port',
      'function a.c#port~2',
      'class a.c#thing',
      'type a.c#color',
      'function a.c#use',
      'function a.c#are_used',
    ]);
    expect(await project.wires()).toEqual([
      'a.c#are_used calls a.c#use',
      'a.c#are_used uses a.c#port ?',
      'a.c#are_used uses a.c#port~2 ?',
      'a.c#use calls a.c#port ?',
      'a.c#use calls a.c#port~2 ?',
    ]);
    const graph = await project.service.get();
    expect(graph.files['a.c']?.problem).toBeUndefined();
  });

  it('only calls code half written when its brackets do not fit', () => {
    expect(isHalfWritten('int a(void) { return FOO(1) BAR; }')).toBe(false);
    expect(isHalfWritten('int a(void) { if (x { } }')).toBe(true);
    expect(isHalfWritten('char *a = "{"; /* { */ int b = \'{\';')).toBe(false);
    expect(isHalfWritten('#ifdef A\nif (a) {\n#else\nif (b) {\n#endif\n}\n')).toBe(false);
    expect(withoutElse('#if A\nif (a) {\n#else\nif (b) {\n#endif\n}')).toBe(
      '     \nif (a) {\n     \n        \n      \n}',
    );
    // Long rows of shouted names once took forever.
    expect(isHalfWritten(`) ${'ABC_DEF_GHI '.repeat(4000)}`)).toBe(true);
  });

  it('takes a function apart', async () => {
    const say = (parts: Part[], depth = 0): string[] =>
      parts.flatMap((part) => [
        `${'  '.repeat(depth)}${part.kind}: ${part.label}`,
        ...say(part.children, depth + 1),
      ]);
    const project = readProject(shop);
    expect(say(await project.service.parts('src/main.c#main'))).toMatchInlineSnapshot(`
      [
        "input: Take argc and argv",
        "step: Work out cart",
        "step: Run port open",
        "step: Run signal",
        "step: Run missing",
        "loop: Count i up to 2",
        "  choice: If one of commands isn't 0, go on at out",
        "step: Close the card ops",
        "step: Run cart free",
        "output: Give back 0",
      ]
    `);
    expect(say(await project.service.parts('src/cart.c#cart_add'))).toMatchInlineSnapshot(`
      [
        "input: Take cart and item",
        "check: Give back -1 if cart is full",
        "  step: Log the line",
        "  output: Give back -1",
        "step: Set one of cart items to item",
        "output: Give back item price",
      ]
    `);
    expect(say(await project.service.parts('include/shop/ops.h#pay_ops'))).toMatchInlineSnapshot(`
      [
        "state: Remember name, pay and close",
      ]
    `);
  });
});
