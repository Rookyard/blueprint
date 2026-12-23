import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { languageOf } from './languages';
import { boxesOf, readProject, wiresOf } from './testing';

const say = (parts: Part[], depth = 0): string[] =>
  parts.flatMap((part) => [
    `${'  '.repeat(depth)}${part.kind}: ${part.label}`,
    ...say(part.children, depth + 1),
  ]);

const shop = {
  'app/Models/Cart.php': `<?php
namespace App\\Models;

use Illuminate\\Database\\Eloquent\\{Model, Relations\\HasMany};

class Cart extends Model
{
    use Counts;
    public function items(): HasMany { return $this->hasMany(Item::class); }
    public function scopeOpen($query) { return $query->where('open', true); }
    public function total(): int
    {
        $sum = 0;
        foreach ($this->items as $item) { $sum += $item->price(); }
        return $sum;
    }
}
`,
  'app/Models/Item.php': `<?php
namespace App\\Models;
class Item extends \\Illuminate\\Database\\Eloquent\\Model { public function price(): int { return $this->price; } }
`,
  'app/Models/Counts.php':
    '<?php\nnamespace App\\Models;\ntrait Counts { public function countUp() { $this->total(); } }\n',
  'app/Services/Payer.php':
    '<?php\nnamespace App\\Services;\ninterface Payer { public function pay(int $amount): bool; }\n',
  'app/Services/CardPayer.php': `<?php
namespace App\\Services;
class CardPayer implements Payer {
    public function pay(int $amount): bool { return $amount < static::most(); }
    private static function most(): int { return 100; }
}
`,
  'app/Http/Controllers/CartController.php': `<?php
namespace App\\Http\\Controllers;
use App\\Models\\Cart as Basket;
use App\\Services\\Payer;
class CartController extends Controller
{
    public function __construct(private readonly Payer $payer) {}
    public function index() { return Basket::open()->get(); }
    public function show(int $id) { return Basket::findOrFail($id)->total(); }
    public function store(Request $request) {
        $cart = Basket::create($request->all());
        $cart->countUp();
        return $this->payer->pay($cart->total()) ? redirect('/') : abort(402);
    }
    public function log(\\Psr\\Log\\LoggerInterface $log) { $log->most(); $log->price(); }
}
`,
  'routes/web.php': `<?php
use App\\Http\\Controllers\\CartController;
Route::get('/cart/{id}', [CartController::class, 'show'])->name('cart.show');
Route::resource('carts', CartController::class);
`,
};

describe('PHP', () => {
  it('follows Laravel: routes, controllers, models, what belongs to them and what is handed in', async () => {
    expect(await wiresOf(shop)).toEqual([
      'app/Http/Controllers/CartController.php#App.Http.Controllers.CartController.index calls app/Models/Cart.php#App.Models.Cart.scopeOpen',
      'app/Http/Controllers/CartController.php#App.Http.Controllers.CartController.show calls app/Models/Cart.php#App.Models.Cart.total',
      'app/Http/Controllers/CartController.php#App.Http.Controllers.CartController.show uses app/Models/Cart.php#App.Models.Cart',
      'app/Http/Controllers/CartController.php#App.Http.Controllers.CartController.store calls app/Models/Cart.php#App.Models.Cart.total',
      'app/Http/Controllers/CartController.php#App.Http.Controllers.CartController.store calls app/Models/Counts.php#App.Models.Counts.countUp',
      'app/Http/Controllers/CartController.php#App.Http.Controllers.CartController.store calls app/Services/CardPayer.php#App.Services.CardPayer.pay ?',
      'app/Http/Controllers/CartController.php#App.Http.Controllers.CartController.store creates app/Models/Cart.php#App.Models.Cart',
      'app/Models/Cart.php#App.Models.Cart extends app/Models/Counts.php#App.Models.Counts',
      'app/Models/Cart.php#App.Models.Cart.items uses app/Models/Item.php#App.Models.Item',
      'app/Models/Cart.php#App.Models.Cart.total calls app/Models/Item.php#App.Models.Item.price',
      'app/Models/Cart.php#App.Models.Cart.total uses app/Models/Cart.php#App.Models.Cart.items',
      'app/Models/Counts.php#App.Models.Counts.countUp calls app/Models/Cart.php#App.Models.Cart.total ?',
      'app/Services/CardPayer.php#App.Services.CardPayer extends app/Services/Payer.php#App.Services.Payer',
      'app/Services/CardPayer.php#App.Services.CardPayer.pay calls app/Services/CardPayer.php#App.Services.CardPayer.most',
      'routes/web.php uses app/Http/Controllers/CartController.php#App.Http.Controllers.CartController.index',
      'routes/web.php uses app/Http/Controllers/CartController.php#App.Http.Controllers.CartController.show',
      'routes/web.php uses app/Http/Controllers/CartController.php#App.Http.Controllers.CartController.store',
    ]);
    const graph = await readProject(shop).service.get();
    expect(graph.files['app/Models/Cart.php']?.packages).toEqual(['Illuminate']);
    expect(graph.files['app/Http/Controllers/CartController.php']?.imports.sort()).toEqual([
      'app/Models/Cart.php',
      'app/Services/Payer.php',
    ]);
    expect(graph.symbols['app/Services/CardPayer.php#App.Services.CardPayer.most']?.exported).toBe(false);
  });

  it('follows WordPress: files that include each other, hooks and shortcodes', async () => {
    const files = {
      'tea.php': `<?php
/** Plugin Name: Tea */
define('TEA_MOST', 5);
require_once plugin_dir_path(__FILE__) . 'inc/class-tea.php';
require_once __DIR__ . '/inc/helpers.php';
if ( ! function_exists( 'tea_boot' ) ) {
	function tea_boot() {
		global $wpdb;
		$tea = new Tea_Plugin();
		$tea->run();
	}
}
add_action( 'plugins_loaded', 'tea_boot' );
add_shortcode( 'tea_boot', 'tea_list' );
`,
      'inc/class-tea.php': `<?php
class Tea_Plugin {
	/** @var Tea_Tin[] */
	protected $tins;
	public function run() {
		add_action( 'init', array( $this, 'register' ) );
		foreach ( $this->tins as $tin ) { $tin->open_up(); }
	}
	public function register() { tea_log( TEA_MOST ); }
}
class Tea_Tin { public function open_up() {} }
`,
      'inc/helpers.php': `<?php
function tea_log( $what ) {}
function tea_list( $atts ) { ?>
	<ul class="tea"><?php foreach ( $atts as $tea ) : ?><li><?php echo tea_name( $tea ); ?></li><?php endforeach; ?></ul>
<?php }
function tea_name( $tea ) { return strtoupper( $tea ); }
`,
      'old/helpers.php': '<?php\nfunction tea_log( $what ) {}\n',
    };
    expect(await wiresOf(files)).toEqual([
      'inc/class-tea.php#Tea_Plugin.register calls inc/helpers.php#tea_log ?',
      'inc/class-tea.php#Tea_Plugin.register calls old/helpers.php#tea_log ?',
      'inc/class-tea.php#Tea_Plugin.register uses tea.php#TEA_MOST',
      'inc/class-tea.php#Tea_Plugin.run calls inc/class-tea.php#Tea_Tin.open_up',
      'inc/class-tea.php#Tea_Plugin.run uses inc/class-tea.php#Tea_Plugin.register',
      'inc/helpers.php#tea_list calls inc/helpers.php#tea_name',
      'tea.php uses inc/helpers.php#tea_list',
      'tea.php uses tea.php#tea_boot',
      'tea.php#tea_boot calls inc/class-tea.php#Tea_Plugin.run',
      'tea.php#tea_boot creates inc/class-tea.php#Tea_Plugin',
    ]);
    const graph = await readProject(files).service.get();
    expect(graph.files['tea.php']?.imports.sort()).toEqual(['inc/class-tea.php', 'inc/helpers.php']);
  });

  it('tells names in different namespaces apart, and falls back to the ones outside of them', async () => {
    const wires = await wiresOf({
      'a.php': `<?php
namespace A;
use B\\Log;
use function B\\{loud, soft as quiet};
function here() {}
function go(?Unknown $x) { here(); loud(); quiet(); outer(); \\outer(); strlen('a'); new Log; new \\Log(); new Cart; $x->shout(); }
`,
      'b.php':
        '<?php\nnamespace B;\nclass Log { function shout() {} }\nfunction loud() {}\nfunction soft() {}\n',
      'c.php': '<?php\nclass Log {}\nclass Cart {}\nfunction outer() {}\nfunction here() {}\n',
      'd.php': '<?php\nnamespace D { function here() {} }\nnamespace { D\\here(); }\n',
    });
    expect(wires).toEqual([
      'a.php#A.go calls a.php#A.here',
      'a.php#A.go calls b.php#B.loud',
      'a.php#A.go calls b.php#B.soft',
      'a.php#A.go calls c.php#outer',
      'a.php#A.go creates b.php#B.Log',
      'a.php#A.go creates c.php#Log',
      'd.php calls d.php#D.here',
    ]);
  });

  it('knows what parent, self, static, closures and nameless classes stand for', async () => {
    const wires = await wiresOf({
      'a.php': `<?php
abstract class Shape {
  public function __construct() { self::check(); static::check(); }
  private static function check() {}
  abstract function area(): int;
  public function twice() { return $this->area() * 2; }
}
final class Square extends Shape {
  private string $name = 'a';
  public function __construct(protected int $side) { parent::__construct(); }
  public function name() { return $this->name; }
  public function area(): int { return $this->side ** 2; }
  public function later() {
    $go = fn () => $this->name();
    return new class { public function area() { return $this->name(); } };
  }
  /** @return self[] */
  public static function some() { return array_map(static fn (self $one) => $one->twice(), []); }
}
foreach (Square::some() as $square) { $square->name(); }
if ($thing instanceof Square) { $thing->later(); }
`,
    });
    expect(wires).toEqual([
      'a.php calls a.php#Square.later',
      'a.php calls a.php#Square.name',
      'a.php calls a.php#Square.some',
      'a.php#Shape.__construct calls a.php#Shape.check',
      'a.php#Shape.twice calls a.php#Square.area ?',
      'a.php#Square extends a.php#Shape',
      'a.php#Square.__construct calls a.php#Shape.__construct',
      'a.php#Square.later calls a.php#Square.name',
      'a.php#Square.some calls a.php#Shape.twice',
    ]);
  });

  it('finds what is worth a box', async () => {
    expect(
      await boxesOf({
        'a.php': `<?php
enum Suit: string { case Hearts = 'H'; case Spades = 'S'; public static function pick(): self { return self::Hearts; } }
interface Payer { const MOST = 3; public function pay(); }
#[Attribute] readonly class Point { public function __construct(public int $x) {} }
const SMALL = 1, TINY = 2;
class Old { var $a; function a() { define('INSIDE', 1); } }
`,
      }),
    ).toEqual([
      'type a.php#Suit',
      'method a.php#Suit.pick',
      'type a.php#Payer',
      'class a.php#Point',
      'method a.php#Point.__construct',
      'value a.php#SMALL',
      'value a.php#TINY',
      'class a.php#Old',
      'method a.php#Old.a',
    ]);
    expect(languageOf('vendor/laravel/framework/src/a.php')).toBe('php');
  });

  it('takes functions and classes apart', async () => {
    const project = readProject({
      'a.php': `<?php
final class Shelf {
    private array $teas = [];
    protected ?string $name = null;

    public function restock(array $orders, Mailer $mailer): int
    {
        if (empty($orders)) {
            throw new NoOrders('Nothing to do');
        }
        $count = 0;
        foreach ($orders as $id => $order) {
            $tea = $this->findTea($order['name']);
            if (!$tea) {
                continue;
            }
            $this->teas[] = $tea;
            $count++;
        }
        if ($count === 0) {
            return 0;
        } elseif ($count > 100) {
            $this->warn();
        } else {
            $mailer->send($count);
        }
        switch ($this->name) {
            case 'green':
            case 'white':
                $this->coolDown();
                break;
            default:
                $this->warmUp();
        }
        try {
            $this->save();
        } catch (Exception $e) {
            log_error($e);
        }
        echo "Added {$count} teas";
        unset($orders);
        return match (true) { $count > 10 => 'many', default => 'few' };
    }
}
`,
    });
    expect(say(await project.service.parts('a.php#Shelf.restock'))).toMatchInlineSnapshot(`
      [
        "input: Take orders and mailer",
        "error: Stop with an error if there are no orders",
        "  error: Stop with an error: Nothing to do",
        "step: Start with count at 0",
        "loop: For each order",
        "  step: Find the tea",
        "  check: Skip if there's no tea",
        "  step: Add tea to teas",
        "  step: Add 1 to count",
        "choice: Choose between 3 ways",
        "  choice: If count is 0, give back 0",
        "  choice: If count is more than 100, warn",
        "  choice: Otherwise, send the count",
        "choice: Choose by name",
        "  choice: When it's "green" or "white": run cool down",
        "  choice: Otherwise: warm up",
        "step: Save",
        "error: If that fails, log the error",
        "step: Print a message",
        "step: Remove orders",
        "choice: Depending on whether count is more than 10",
        "  choice: If count is more than 10, give back "many"",
        "  choice: Otherwise, give back "few"",
      ]
    `);
    expect(say(await project.service.parts('a.php#Shelf'))).toMatchInlineSnapshot(`
      [
        "state: Remember teas and name",
        "member: Restock",
      ]
    `);
  });

  it('says what a comment says, without the tags for tools', async () => {
    const { service } = readProject({
      'a.php':
        '<?php\n/** @return Tea[] */\nfunction all() {}\n\n/**\n * Every tea, sorted.\n * @param string $by\n */\nfunction sorted($by) {}\n',
    });
    const { symbols } = await service.get();
    expect([symbols['a.php#all']?.doc, symbols['a.php#sorted']?.doc]).toEqual([
      undefined,
      'Every tea, sorted.',
    ]);
  });
});
