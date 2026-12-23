import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { boxesOf, readProject, wiresOf } from './testing';

const say = (parts: Part[], depth = 0): string[] =>
  parts.flatMap((part) => [
    `${'  '.repeat(depth)}${part.kind}: ${part.label}`,
    ...say(part.children, depth + 1),
  ]);

const shop = {
  'Shop/Shop.csproj': '<Project><ItemGroup><Using Include="Shop.Tools" /></ItemGroup></Project>\n',
  'Shop/Program.cs': `using Shop.Api;
var builder = WebApplication.CreateBuilder(args);
builder.Services.AddShop();
var app = builder.Build();
app.MapGet("/carts/{id}", async (int id, ICartStore carts) =>
{
    var cart = await carts.FindAsync(id);
    return cart is null ? Results.NotFound() : Results.Ok(cart.Total);
});
app.MapPost("/pay", Pay);
app.Run();

static async Task<IResult> Pay(int id, ShopDb db)
{
    var cart = await db.Carts.FirstOrDefaultAsync(one => one.Id == id);
    foreach (var item in cart.Items) item.Release();
    return Results.Ok();
}
`,
  'Shop/Usings.cs': 'global using Shop.Data;\n',
  'Shop/Data.cs': `namespace Shop.Data
{
    public interface IStore<T> where T : class { Task<T?> FindAsync(int id); }
    public interface ICartStore : IStore<Cart> { }
    public class CartStore(ShopDb db) : ICartStore
    {
        public Task<Cart?> FindAsync(int id) => db.Carts.FirstOrDefaultAsync(one => one.Id == id);
    }
    public class ShopDb : DbContext { public DbSet<Cart> Carts { get; set; } }
    public class Cart
    {
        public int Id { get; set; }
        public List<Item> Items { get; } = [];
        public decimal Total => Items.Where(i => !i.IsFree).Sum(i => i.Price) + Limits.Shipping;
    }
    public record Item(string Name, decimal Price) { public bool IsFree => Price == 0; public void Release() { } }
}
`,
  'Shop/Tools.cs': `namespace Shop.Tools;
public static class Limits { public const decimal Shipping = 4; private const int Own = 2; }
`,
  'Shop/Api/Setup.cs': `namespace Shop.Api;
public static class Setup
{
    public static IServiceCollection AddShop(this IServiceCollection services)
    {
        services.AddScoped<ICartStore, CartStore>();
        return services;
    }
}
`,
};
const short = (text: string) => text.replaceAll('Shop/', '');

describe('C#', () => {
  it('finds types, methods and what is worked out, and leaves out what is only kept', async () => {
    expect((await boxesOf(shop)).map(short)).toEqual([
      'class Api/Setup.cs#Setup',
      'method Api/Setup.cs#Setup.AddShop',
      'type Data.cs#IStore',
      'type Data.cs#ICartStore',
      'class Data.cs#CartStore',
      'method Data.cs#CartStore.FindAsync',
      'class Data.cs#ShopDb',
      'class Data.cs#Cart',
      'method Data.cs#Cart.Total',
      'class Data.cs#Item',
      'method Data.cs#Item.IsFree',
      'method Data.cs#Item.Release',
      'function Program.cs#Pay',
      'class Tools.cs#Limits',
      'value Tools.cs#Limits.Shipping',
    ]);
  });

  it('follows interfaces, extension methods, queries, records and usings of a whole project', async () => {
    expect((await wiresOf(shop)).map(short)).toEqual([
      'Api/Setup.cs#Setup.AddShop creates Data.cs#CartStore',
      'Data.cs#Cart.Total uses Data.cs#Item.IsFree',
      'Data.cs#Cart.Total uses Tools.cs#Limits.Shipping',
      'Data.cs#CartStore extends Data.cs#ICartStore',
      'Data.cs#ICartStore extends Data.cs#IStore',
      'Program.cs calls Api/Setup.cs#Setup.AddShop ?',
      'Program.cs calls Data.cs#CartStore.FindAsync ?',
      'Program.cs uses Data.cs#Cart.Total',
      'Program.cs uses Program.cs#Pay',
      'Program.cs#Pay calls Data.cs#Item.Release',
    ]);
  });

  it('joins the pieces of a class, its events and what Unity hands out', async () => {
    const files = {
      'Player.cs': `using UnityEngine;
/// <summary>
/// Moves around. Dies when <see cref="Player.Health"/> is gone.
/// </summary>
public partial class Player : MonoBehaviour
{
    [SerializeField] private Bullet prefab;
    public static event System.Action Died;
    public int Health { get; private set; } = 3;
    void Update()
    {
        if (Input.GetButtonDown("Fire1")) Shoot();
        GameManager.Instance.Pause();
    }
    void Shoot() { var bullet = Instantiate(prefab); bullet.Launch(); }
    void OnTriggerEnter2D(Collider2D other)
    {
        if (other.TryGetComponent<Bullet>(out var bullet)) bullet.Fade();
        Died?.Invoke();
    }
}
`,
      'Player.Sounds.cs': 'public partial class Player { void Steps() { Shoot(); } }\n',
      'Bullet.cs':
        'public class Bullet : MonoBehaviour { public void Launch() {} public void Fade() => Destroy(gameObject); }\n',
      'Game.cs': `public class Singleton<T> : MonoBehaviour where T : Component { public static T Instance { get; private set; } }
public class GameManager : Singleton<GameManager>
{
    void OnEnable() => Player.Died += Over;
    public void Pause() { }
    void Over() { }
}
`,
    };
    const project = readProject(files);
    expect(await project.wires()).toEqual([
      'Game.cs#GameManager extends Game.cs#Singleton',
      'Game.cs#GameManager.OnEnable uses Game.cs#GameManager.Over',
      'Player.Sounds.cs#Player extends Player.cs#Player',
      'Player.Sounds.cs#Player.Steps calls Player.cs#Player.Shoot',
      'Player.cs#Player.OnTriggerEnter2D calls Bullet.cs#Bullet.Fade',
      'Player.cs#Player.OnTriggerEnter2D calls Game.cs#GameManager.Over ?',
      'Player.cs#Player.Shoot calls Bullet.cs#Bullet.Launch',
      'Player.cs#Player.Update calls Game.cs#GameManager.Pause',
      'Player.cs#Player.Update calls Player.cs#Player.Shoot',
    ]);
    const graph = await project.service.get();
    expect(graph.symbols['Player.cs#Player']?.doc).toBe('Moves around.');
    expect(graph.symbols['Player.cs#Player.Shoot']).toMatchObject({
      parentId: 'Player.cs#Player',
      exported: false,
    });
    expect(say(await project.service.parts('Player.cs#Player.OnTriggerEnter2D'))).toEqual([
      'input: Take other',
      'choice: If bullet is there, run fade',
      'step: Tell others about died',
    ]);
  });

  it('makes no wire when it is only a guess, or comes from a library', async () => {
    const wires = await wiresOf({
      'A.cs': `using Other;
namespace One;
class A
{
    void Go(Unknown x, List<int> all, string text)
    {
        x.Render();
        all.Sweep();
        all.Add(1);
        text.Trim();
        var cart = new Cart();
        Local();
        void Inner() { }
    }
    void Hidden() { }
}
`,
      'B.cs':
        'namespace Two; class B { public void Render() {} public void Sweep() {} public void Add(int a) {} }\n',
      'C.cs':
        'namespace Three; class C { public void Render() {} void Local() {} void X() { Inner(); } } class Cart { }\n',
      'D.cs': 'namespace Four; class D { void Go(Other o) { o.Hidden(); } }\n',
    });
    expect(wires).toEqual([]);
  });

  it('tells two types of one name apart by what a file uses', async () => {
    const wires = await wiresOf({
      'A.cs': 'namespace Shop.Models; public class Cart { public void Pay() {} }\n',
      'B.cs': 'namespace Shop.Dtos; public class Cart { public void Pay() {} }\n',
      'C.cs':
        'using Shop.Dtos;\nnamespace Shop.Web; class C { void Go() { new Cart().Pay(); } enum Kind { A } Kind kind; }\n',
      'D.cs':
        'using Shop.Models;\nusing Dto = Shop.Dtos.Cart;\nclass D { void Go(Cart a, Dto b) { a.Pay(); } }\n',
    });
    expect(wires).toEqual([
      'C.cs#C.Go calls B.cs#Cart.Pay',
      'C.cs#C.Go creates B.cs#Cart',
      'D.cs#D.Go calls A.cs#Cart.Pay',
    ]);
  });

  it('gets past both halves of an #if', async () => {
    const project = readProject({
      'A.cs': `class A
{
#if NET8_0
    public void Go(int a) {
#else
    public void Go(int a, int b) {
#endif
        Run();
    }
    void Run() { }
}
`,
    });
    expect((await project.service.get()).files['A.cs']?.problem).toBeUndefined();
    expect(await project.wires()).toEqual(['A.cs#A.Go calls A.cs#A.Run']);
  });

  it('takes a function apart', async () => {
    const text = `class Carts : ControllerBase
{
    /// <summary>One cart, by its id.</summary>
    [HttpGet("{id}")]
    public async Task<ActionResult<Dto>> Get(int id, CancellationToken token = default)
    {
        var cart = await _carts.FindAsync(id, token);
        if (cart is null)
        {
            _logger.LogWarning("No cart {Id}", id);
            return NotFound();
        }
        for (int i = 0; i < cart.Items.Count; i++) Check(cart.Items[i]);
        cart.Changed += OnChanged;
        switch (cart.State)
        {
            case State.Open:
            case State.Late: cart.Remind(); break;
            default: throw new InvalidOperationException("closed");
        }
        return Ok(cart.ToDto());
    }
    decimal Shipping(decimal most) => most switch { > 100 => 0, _ => 10 };
}
`;
    const project = readProject({ 'a.cs': text });
    expect(say(await project.service.parts('a.cs#Carts.Get'))).toEqual([
      'input: Take ID and token',
      'step: Pick from carts',
      'check: Give back "not found" if cart is missing',
      '  step: Log a warning',
      '  output: Give back "not found"',
      'loop: Go through cart items one by one',
      '  step: Check one of cart items',
      'step: Listen for "changed"',
      'choice: Choose by cart',
      "  choice: When it's open or late: run remind",
      '  choice: Otherwise: stop with an error: closed',
      'output: Give back cart',
    ]);
    expect(say(await project.service.parts('a.cs#Carts.Shipping'))).toEqual([
      'input: Take most',
      'choice: Choose by most',
      "  choice: When it's more than 100: give back 0",
      '  choice: Otherwise: give back 10',
    ]);
  });

  it('says what a lock and a test inside of a call are for', async () => {
    const { service } = readProject({
      'Shelf.cs':
        'public class Shelf {\n  SemaphoreSlim _lock = new(1);\n  List<Tea> _teas = [];\n  public async Task Drop(int id) {\n    await _lock.WaitAsync();\n    _teas.RemoveAll(tea => tea.Id == id);\n    _lock.Release();\n  }\n}\n',
    });
    const labels = (await service.parts('Shelf.cs#Shelf.Drop')).map((part) => part.label);
    expect(labels).toContain('Wait for the lock');
    expect(labels).toContain('Remove teas where tea ID is ID');
  });
});
