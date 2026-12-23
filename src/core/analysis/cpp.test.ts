import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { withoutMiddle } from './c/ready';
import { ready, withoutLoose, withoutMarks } from './cpp/ready';
import { languageOf } from './languages';
import { readProject, wiresOf } from './testing';

const shop = {
  'app/main.cpp': `#include <iostream>
#include <algorithm>
#include "shop/cart.h"
#include "../src/card.h"

using shop::Cart;
namespace s = shop;

static void show(const Cart& cart) {
  std::for_each(cart.things().begin(), cart.things().end(), [](const auto& item) { std::cout << item.name; });
}

int main(int argc, char** argv) {
  auto cart = Cart::make("Ada");
  shop::Item tea{"tea", 300};
  cart->add(tea, 2);
  *cart += s::Item{"cup", 100};
  Card card(5000);
  auto pay = [&](shop::Payer& payer) { return cart->checkout(payer); };
  if (!pay(card)) {
    std::cerr << "no\\n";
    return 1;
  }
  auto* other = new Cart("Bob");
  other->add(tea);
  delete other;
  std::unique_ptr<shop::Payer> payer = std::make_unique<Card>(3);
  payer->pay(3);
  show(*cart);
  std::cout << shop::count(*cart) << cart->total();
  return 0;
}
`,
  'include/shop/cart.h': `#pragma once
#include <memory>
#include <string>
#include <vector>
#include "shop/item.h"

namespace shop {

class Log;

/// How someone pays.
class Payer {
 public:
  virtual ~Payer() = default;
  virtual bool pay(int amount) = 0;
  virtual std::string name() const { return "someone"; }
};

/**
 * What someone wants to buy.
 */
template <typename T = Item>
class SHOP_API Holder {
 public:
  void put(T thing) { things_.push_back(std::move(thing)); }
  const std::vector<T>& things() const { return things_; }

 protected:
  std::vector<T> things_;
};

class Cart final : public Holder<Item>, private NonCopyable {
 public:
  enum class State { Open, Paid = 2 };
  struct Line {
    Item item;
    int count = 1;
    int total() const { return item.price() * count; }
  };

  explicit Cart(std::string owner, std::shared_ptr<Log> log = nullptr);
  Cart(const Cart&) = delete;
  ~Cart();

  void add(const Item& item, int count = 1);
  int total() const;
  bool checkout(Payer& payer);
  bool empty() const noexcept { return lines_.empty(); }
  Cart& operator+=(const Item& item);
  explicit operator bool() const { return !empty(); }
  static std::unique_ptr<Cart> make(const std::string& owner);

 private:
  void notify();
  static constexpr int kMost = 20;
  std::string owner_;
  std::vector<Line> lines_;
  std::shared_ptr<Log> log_;
  State state_ = State::Open;
};

int count(const Cart& cart);

}  // namespace shop
`,
  'include/shop/item.h': `#ifndef SHOP_ITEM_H
#define SHOP_ITEM_H
#include <string>
namespace shop {
struct Item {
  std::string name;
  int cents = 0;
  int price() const { return cents; }
};
inline bool operator==(const Item& a, const Item& b) { return a.name == b.name; }
}
#endif
`,
  'src/card.cpp': `#include "card.h"
#include "log.h"
using namespace shop;
Card::Card(int limit) : limit_(limit) {}
bool Card::pay(int amount) {
  if (amount > limit_) return false;
  limit_ -= amount;
  Log log;
  log.write("paid");
  return true;
}
`,
  'src/card.h': `#pragma once
#include "shop/cart.h"
class Card : public shop::Payer {
public:
  explicit Card(int limit);
  bool pay(int amount) override;
private:
  int limit_;
};
`,
  'src/cart.cpp': `#include "shop/cart.h"
#include <numeric>
#include "log.h"

namespace shop {
namespace {
constexpr int kTax = 19;
int withTax(int amount) { return amount + amount * kTax / 100; }
}  // namespace

Cart::Cart(std::string owner, std::shared_ptr<Log> log)
    : owner_(std::move(owner)), log_{std::move(log)} {
  notify();
}
Cart::~Cart() = default;

/// Puts more of it in.
void Cart::add(const Item& item, int count) {
  if (lines_.size() >= kMost) throw std::length_error("full");
  for (auto& line : lines_) {
    if (line.item == item) {
      line.count += count;
      return;
    }
  }
  lines_.push_back({item, count});
  put(item);
  notify();
}

int Cart::total() const {
  int sum = 0;
  for (const Line& line : lines_) sum += line.total();
  return withTax(sum);
}

bool Cart::checkout(Payer& payer) {
  if (empty()) return false;
  if (!payer.pay(total())) {
    log_->write("no money from " + payer.name());
    return false;
  }
  state_ = State::Paid;
  return true;
}

Cart& Cart::operator+=(const Item& item) {
  add(item);
  return *this;
}

std::unique_ptr<Cart> Cart::make(const std::string& owner) {
  return std::make_unique<Cart>(owner, std::make_shared<Log>());
}

void Cart::notify() { if (log_) log_->write(owner_); }
}  // namespace shop

int shop::count(const Cart& cart) { return static_cast<int>(cart.things().size()); }
`,
  'src/log.cpp': `#include "log.h"
#include <iostream>
namespace shop {
void Log::write(const std::string& line) { std::cout << line << std::endl; }
}
`,
  'src/log.h': `#pragma once
#include <string>
namespace shop {
class Log {
 public:
  void write(const std::string& line);
};
}
`,
  'tests/cart_test.cpp': `#include <gtest/gtest.h>
#include "shop/cart.h"
class CartTest : public ::testing::Test {
 protected:
  void SetUp() override { cart.add(tea); }
  shop::Cart cart{"Ada"};
  shop::Item tea{"tea", 1};
};
TEST_F(CartTest, Adds) { cart.add(tea, 2); EXPECT_EQ(cart.total(), 3); }
TEST(Cart, IsEmpty) { shop::Cart cart("x"); EXPECT_TRUE(cart.empty()); }
TEST_CASE("adds things", "[cart]") { shop::Cart c("a"); REQUIRE(c.total() == 0); }
`,
};
const player = {
  'window.h': `#pragma once
#include <QMainWindow>
class QPushButton;
class Player;
class Window : public QMainWindow {
    Q_OBJECT
    Q_PROPERTY(int volume READ volume WRITE setVolume NOTIFY volumeChanged)

public:
    explicit Window(QWidget *parent = nullptr);
    int volume() const { return m_volume; }
    Q_INVOKABLE void play(const QString &name);

signals:
    void volumeChanged(int volume);

public slots:
    void setVolume(int volume);

private slots:
    void onPlay();

private:
    int m_volume = 0;
    QPushButton *m_button;
    Player *m_player;
};
class Player : public QObject {
    Q_OBJECT
public:
    void start(const QString &name);
public slots:
    void setLoudness(int loudness);
};
`,
  'window.cpp': `#include "window.h"
Window::Window(QWidget *parent)
    : QMainWindow(parent), m_button(new QPushButton(tr("Play"), this)), m_player(new Player)
{
    connect(m_button, &QPushButton::clicked, this, &Window::onPlay);
    connect(this, &Window::volumeChanged, m_player, &Player::setLoudness);
}
void Window::setVolume(int volume)
{
    if (m_volume == volume)
        return;
    m_volume = volume;
    emit volumeChanged(volume);
}
void Window::onPlay() { play(QStringLiteral("song")); }
void Window::play(const QString &name) { m_player->start(name); show(); }
void Player::start(const QString &name) { qDebug() << name; }
void Player::setLoudness(int loudness) { Q_UNUSED(loudness); }
`,
};
const game = {
  'Hero.h': `#pragma once
#include "CoreMinimal.h"
#include "GameFramework/Character.h"
#include "Hero.generated.h"
DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FOnDeath, AHero*, Hero);
UENUM(BlueprintType)
enum class EMood : uint8 { Calm UMETA(DisplayName = "Calm"), Angry };
/** Someone who fights. */
UCLASS(Blueprintable, meta = (DisplayName = "Hero"))
class GAME_API AHero : public ACharacter
{
	GENERATED_BODY()
public:
	AHero();
	virtual void BeginPlay() override;
	UFUNCTION(BlueprintCallable, Category = "Health")
	void Hurt(float Amount);
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Health", meta = (ClampMin = "0"))
	float Health = 100.f;
	UPROPERTY(BlueprintAssignable)
	FOnDeath OnDeath;
	FORCEINLINE float GetHealth() const { return Health; }
private:
	UPROPERTY(VisibleAnywhere)
	TObjectPtr<class UBag> Bag;
	void Die();
};
UCLASS()
class GAME_API UBag : public UActorComponent
{
	GENERATED_BODY()
public:
	void Drop(int32 Count);
};
`,
  'Hero.cpp': `#include "Hero.h"
AHero::AHero()
{
	PrimaryActorTick.bCanEverTick = true;
	Bag = CreateDefaultSubobject<UBag>(TEXT("Bag"));
}
void AHero::BeginPlay()
{
	Super::BeginPlay();
	UE_LOG(LogTemp, Warning, TEXT("Hello %f"), GetHealth());
	if (AHero* Other = Cast<AHero>(GetOwner())) { Other->Hurt(3.f); }
}
void AHero::Hurt(float Amount)
{
	Health = FMath::Clamp(Health - Amount, 0.f, 100.f);
	if (Health <= 0.f) Die();
}
void AHero::Die() { Bag->Drop(3); OnDeath.Broadcast(this); Destroy(); }
void UBag::Drop(int32 Count) {}
`,
};

const say = (parts: Part[], depth = 0): string[] =>
  parts.flatMap((part) => [
    `${'  '.repeat(depth)}${part.kind}: ${part.label}`,
    ...say(part.children, depth + 1),
  ]);

describe('C++', () => {
  it('has a box for what is written, called what people call it', async () => {
    const graph = await readProject(shop).service.get();
    const boxes = Object.values(graph.symbols).filter((box) => box.kind !== 'file');
    expect(boxes.map((box) => `${box.kind} ${box.id} ${box.name}`).sort()).toMatchInlineSnapshot(`
      [
        "class include/shop/cart.h#shop.Cart Cart",
        "class include/shop/cart.h#shop.Cart.Line Line",
        "class include/shop/cart.h#shop.Holder Holder",
        "class include/shop/cart.h#shop.Payer Payer",
        "class include/shop/item.h#shop.Item Item",
        "class src/card.h#Card Card",
        "class src/log.h#shop.Log Log",
        "class tests/cart_test.cpp#CartTest CartTest",
        "function app/main.cpp#main main",
        "function app/main.cpp#show show",
        "function include/shop/item.h#shop.operator== operator==",
        "function src/cart.cpp#shop.count shop::count",
        "function src/cart.cpp#shop.withTax withTax",
        "function tests/cart_test.cpp#IsEmpty IsEmpty",
        "function tests/cart_test.cpp#adds_things adds things",
        "method include/shop/cart.h#shop.Cart.Line.total total",
        "method include/shop/cart.h#shop.Cart.empty empty",
        "method include/shop/cart.h#shop.Cart.operator_bool operator bool",
        "method include/shop/cart.h#shop.Holder.put put",
        "method include/shop/cart.h#shop.Holder.things things",
        "method include/shop/cart.h#shop.Payer.name name",
        "method include/shop/item.h#shop.Item.price price",
        "method src/card.cpp#Card.Card Card::Card",
        "method src/card.cpp#Card.pay Card::pay",
        "method src/cart.cpp#shop.Cart.Cart Cart::Cart",
        "method src/cart.cpp#shop.Cart.add Cart::add",
        "method src/cart.cpp#shop.Cart.checkout Cart::checkout",
        "method src/cart.cpp#shop.Cart.make Cart::make",
        "method src/cart.cpp#shop.Cart.notify Cart::notify",
        "method src/cart.cpp#shop.Cart.operator+= Cart::operator+=",
        "method src/cart.cpp#shop.Cart.total Cart::total",
        "method src/log.cpp#shop.Log.write Log::write",
        "method tests/cart_test.cpp#CartTest.Adds Adds",
        "method tests/cart_test.cpp#CartTest.SetUp SetUp",
        "type include/shop/cart.h#shop.Cart.State State",
        "value src/cart.cpp#shop.kTax kTax",
      ]
    `);
    expect(Object.values(graph.files).filter((file) => file.problem)).toEqual([]);
    expect(graph.symbols['include/shop/cart.h#shop.Holder']).toMatchObject({
      doc: 'What someone wants to buy.',
      signature: 'template <typename T = Item> class SHOP_API Holder',
    });
    expect(graph.symbols['include/shop/cart.h#shop.Cart.empty']).toMatchObject({
      parentId: 'include/shop/cart.h#shop.Cart',
      exported: true,
    });
    expect(graph.symbols['src/cart.cpp#shop.withTax']?.exported).toBe(false);
    expect(graph.files['tests/cart_test.cpp']?.packages).toEqual(['gtest']);
  });

  it('follows calls through headers, members, templates, pointers and overrides', async () => {
    expect(await wiresOf(shop)).toMatchInlineSnapshot(`
      [
        "app/main.cpp#main calls app/main.cpp#show",
        "app/main.cpp#main calls src/card.cpp#Card.pay ?",
        "app/main.cpp#main calls src/cart.cpp#shop.Cart.add",
        "app/main.cpp#main calls src/cart.cpp#shop.Cart.checkout",
        "app/main.cpp#main calls src/cart.cpp#shop.Cart.make",
        "app/main.cpp#main calls src/cart.cpp#shop.Cart.total",
        "app/main.cpp#main calls src/cart.cpp#shop.count",
        "app/main.cpp#main creates include/shop/cart.h#shop.Cart",
        "app/main.cpp#main creates include/shop/item.h#shop.Item",
        "app/main.cpp#main creates src/card.h#Card",
        "app/main.cpp#show calls include/shop/cart.h#shop.Holder.things",
        "include/shop/cart.h#shop.Cart extends include/shop/cart.h#shop.Holder",
        "include/shop/cart.h#shop.Cart.Line.total calls include/shop/item.h#shop.Item.price",
        "include/shop/cart.h#shop.Cart.operator_bool calls include/shop/cart.h#shop.Cart.empty",
        "src/card.cpp#Card.pay calls src/log.cpp#shop.Log.write",
        "src/card.cpp#Card.pay creates src/log.h#shop.Log",
        "src/card.h#Card extends include/shop/cart.h#shop.Payer",
        "src/cart.cpp#shop.Cart.Cart calls src/cart.cpp#shop.Cart.notify",
        "src/cart.cpp#shop.Cart.add calls include/shop/cart.h#shop.Holder.put",
        "src/cart.cpp#shop.Cart.add calls src/cart.cpp#shop.Cart.notify",
        "src/cart.cpp#shop.Cart.checkout calls include/shop/cart.h#shop.Cart.empty",
        "src/cart.cpp#shop.Cart.checkout calls include/shop/cart.h#shop.Payer.name",
        "src/cart.cpp#shop.Cart.checkout calls src/card.cpp#Card.pay ?",
        "src/cart.cpp#shop.Cart.checkout calls src/cart.cpp#shop.Cart.total",
        "src/cart.cpp#shop.Cart.checkout calls src/log.cpp#shop.Log.write",
        "src/cart.cpp#shop.Cart.make creates include/shop/cart.h#shop.Cart",
        "src/cart.cpp#shop.Cart.make creates src/log.h#shop.Log",
        "src/cart.cpp#shop.Cart.notify calls src/log.cpp#shop.Log.write",
        "src/cart.cpp#shop.Cart.operator+= calls src/cart.cpp#shop.Cart.add",
        "src/cart.cpp#shop.Cart.total calls include/shop/cart.h#shop.Cart.Line.total",
        "src/cart.cpp#shop.Cart.total calls src/cart.cpp#shop.withTax",
        "src/cart.cpp#shop.count calls include/shop/cart.h#shop.Holder.things",
        "src/cart.cpp#shop.withTax uses src/cart.cpp#shop.kTax",
        "tests/cart_test.cpp#CartTest.Adds calls src/cart.cpp#shop.Cart.add",
        "tests/cart_test.cpp#CartTest.Adds calls src/cart.cpp#shop.Cart.total",
        "tests/cart_test.cpp#CartTest.SetUp calls src/cart.cpp#shop.Cart.add",
        "tests/cart_test.cpp#IsEmpty calls include/shop/cart.h#shop.Cart.empty",
        "tests/cart_test.cpp#IsEmpty creates include/shop/cart.h#shop.Cart",
        "tests/cart_test.cpp#adds_things calls src/cart.cpp#shop.Cart.total",
        "tests/cart_test.cpp#adds_things creates include/shop/cart.h#shop.Cart",
      ]
    `);
  });

  it("reads past Qt's words and follows a signal to its slot", async () => {
    const project = readProject(player);
    expect(await project.wires()).toMatchInlineSnapshot(`
      [
        "window.cpp#Window.Window creates window.h#Player",
        "window.cpp#Window.Window uses window.cpp#Player.setLoudness",
        "window.cpp#Window.Window uses window.cpp#Window.onPlay",
        "window.cpp#Window.onPlay calls window.cpp#Window.play",
        "window.cpp#Window.play calls window.cpp#Player.start",
        "window.cpp#Window.setVolume calls window.cpp#Player.setLoudness ?",
      ]
    `);
    expect((await project.service.get()).files['window.cpp']?.packages).toEqual([]);
    expect((await project.service.get()).files['window.h']?.packages).toEqual(['Qt']);
  });

  it("reads past Unreal's macros", async () => {
    const project = readProject(game);
    expect(await project.wires()).toMatchInlineSnapshot(`
      [
        "Hero.cpp#AHero.AHero creates Hero.h#UBag",
        "Hero.cpp#AHero.BeginPlay calls Hero.cpp#AHero.Hurt",
        "Hero.cpp#AHero.BeginPlay calls Hero.h#AHero.GetHealth",
        "Hero.cpp#AHero.Die calls Hero.cpp#UBag.Drop",
        "Hero.cpp#AHero.Hurt calls Hero.cpp#AHero.Die",
      ]
    `);
    const graph = await project.service.get();
    expect(graph.symbols['Hero.h#AHero']).toMatchObject({ kind: 'class', doc: 'Someone who fights.' });
    expect(graph.symbols['Hero.h#EMood']?.kind).toBe('type');
  });

  it('keeps types of one name in two programs apart', async () => {
    const app = (what: string) =>
      `class App {\n public:\n  void run() { ${what}(); }\n  void ${what}() {}\n};\nint main() { App app; app.run(); }\n`;
    expect(await wiresOf({ 'one/main.cpp': app('draw'), 'two/main.cpp': app('show') })).toEqual([
      'one/main.cpp#App.run calls one/main.cpp#App.draw',
      'one/main.cpp#main calls one/main.cpp#App.run',
      'one/main.cpp#main creates one/main.cpp#App',
      'two/main.cpp#App.run calls two/main.cpp#App.show',
      'two/main.cpp#main calls two/main.cpp#App.run',
      'two/main.cpp#main creates two/main.cpp#App',
    ]);
  });

  it('makes no wire from a name alone', async () => {
    const wires = await wiresOf({
      'cart.h':
        '#include <vector>\nclass Cart { public: int size() { return 1; } void push_back(int a) {} int total() { return 1; } };\n',
      // Nothing says what these are, and nearly everything has a size. Its base could have a total too.
      'use.cpp': `#include <vector>
class Window : public QWidget {
  void a(Unknown& one) { one.size(); one.push_back(1); std::vector<int> all; all.size(); }
  void b() { total(); std::move(all_); }
};
Color color;
`,
    });
    expect(wires).toEqual([]);
  });

  it('survives a field that is called like its type', async () => {
    const wires = await wiresOf({
      'log.h': `#include <string>
namespace level { enum level_enum { debug }; int of(level_enum one) { return one; } }
struct Msg { level::level_enum level{level::debug}; std::string toString; int go() { return level::of(level); } };
`,
    });
    expect(wires).toEqual(['log.h#Msg.go calls log.h#level.of']);
  });

  it('tells a header of C++ from one of C or Objective-C', () => {
    const is = (text: string) => languageOf('a.h', text);
    expect(is('#include <stdio.h>\n#ifdef __cplusplus\nextern "C" {\n#endif\nint go(void);\n')).toBe('c');
    expect(is('/* a class of its own\n * class Cart: no */\nstruct cart { int count; };\n')).toBe('c');
    expect(is('#pragma once\nclass Cart;\n')).toBe('cpp');
    expect(is('namespace shop {\nint go();\n}\n')).toBe('cpp');
    expect(is('#include <vector>\nint go();\n')).toBe('cpp');
    expect(is('struct Point { int x; int sum() const { return x; } };\n')).toBe('cpp');
    expect(is('#include <vector>\n@interface Cart : NSObject\n@end\n')).not.toBe('cpp');
    expect(languageOf('a.hpp')).toBe('cpp');
    // Looking through a long file that says nothing is quick.
    const start = performance.now();
    is('int a_long_name_of_a_function(struct some_thing *with, int many_things);\n'.repeat(8000));
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it('hides only what stands in the way, letter for letter', () => {
    const same = (text: string, by: (text: string) => string | undefined) => {
      const next = by(text) ?? text;
      expect(next).toHaveLength(text.length);
      return next.replace(/ +/g, ' ');
    };
    expect(same('  Q_PROPERTY(int a READ a)\n  int b;\n', ready)).toBe(' \n int b;\n');
    expect(same('signals:\n void a();\nprivate slots:\n', ready)).toBe(' \n void a();\nprivate :\n');
    expect(same('emit changed(1); out.emit(1);', ready)).toBe(' changed(1); out.emit(1);');
    expect(same('SHOP_API Cart* make();\nHANDLE x = 1;\n', withoutMarks)).toBe(
      ' Cart* make();\nHANDLE x = 1;\n',
    );
    expect(same('class A {\n  NO_COPY(A)\n  int b;\n};\n', withoutLoose)).toBe('class A {\n \n int b;\n};\n');
    expect(same('enum A {\n  RED\n};\nint a =\n  MOST\n  + 1;\n', withoutLoose)).toBe(
      'enum A {\n RED\n};\nint a =\n MOST\n + 1;\n',
    );
    expect(same('A(int b) :\n#if X\n  c(b),\n#else\n  c(0),\n#endif\n  d(b) {}\n', withoutMiddle)).toBe(
      'A(int b) :\n \n c(b),\n \n \n \n d(b) {}\n',
    );
    for (const slow of ['ABC_DEF_GHI ', 'ABC_DEF_GHI\n', 'ABC_DEF_GHI(', 'Q_OBJECT ', '#if A\n']) {
      const start = performance.now();
      const text = slow.repeat(4000);
      for (const by of [ready, withoutMarks, withoutLoose, withoutMiddle]) same(text, by);
      expect(performance.now() - start, slow).toBeLessThan(2500);
    }
  });

  it('takes functions and classes apart', async () => {
    const { service } = readProject(shop);
    const all = async (id: string) => say(await service.parts(id));
    expect(await all('src/cart.cpp#shop.Cart.Cart')).toEqual([
      'input: Take owner and log',
      'step: Set owner',
      'step: Set log',
      'step: Notify',
    ]);
    expect(await all('src/cart.cpp#shop.Cart.checkout')).toMatchInlineSnapshot(`
      [
        "input: Take payer",
        "check: Say no if it is empty",
        "check: Say no if pay says no for total",
        "  step: Write the log",
        "  output: Say no",
        "step: Set state to paid",
        "output: Say yes",
      ]
    `);
    expect(await all('app/main.cpp#main')).toMatchInlineSnapshot(`
      [
        "input: Take argc and argv",
        "step: Make "Ada" as cart and 4 more",
        "  step: Make "Ada" as cart",
        "  step: Make tea from "tea"",
        "  step: Add tea to cart",
        "  step: Add to cart",
        "  step: Make card from 5000",
        "step: Helper: pay",
        "  output: Give back the result",
        "check: Give back 1 if pay says no for card",
        "  step: Print an error",
        "  output: Give back 1",
        "step: Make other from "Bob" and 6 more",
        "  step: Make other from "Bob"",
        "  step: Add tea to other",
        "  step: Give back the memory of other",
        "  step: Make payer from 3",
        "  step: Run pay",
        "  step: Show the cart",
        "  step: Print a message",
        "output: Give back 0",
      ]
    `);
    expect(await all('include/shop/cart.h#shop.Payer')).toMatchInlineSnapshot(`
      [
        "member: Pay",
        "member: Name",
      ]
    `);
  });

  it('says what is read from a stream', async () => {
    const { service } = readProject({
      'a.cpp':
        '#include <iostream>\nint load(std::istream& in) {\n  int tempo = 0;\n  in >> tempo;\n  std::string line;\n  while (std::getline(in, line)) use(line);\n  while (tempo > 9) tempo--;\n  return tempo >> 1;\n}\n',
    });
    const labels = (await service.parts('a.cpp#load')).map((part) => part.label);
    expect(labels).toContain('Read the tempo');
    expect(labels).toContain('For each line');
    expect(labels).toContain('Repeat while tempo is more than 9');
  });
});
