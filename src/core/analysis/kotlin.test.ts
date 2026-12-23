import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { boxesOf, readProject, wiresOf } from './testing';

const say = (parts: Part[], depth = 0): string[] =>
  parts.flatMap((part) => [
    `${'  '.repeat(depth)}${part.kind}: ${part.label}`,
    ...say(part.children, depth + 1),
  ]);

const app = {
  'ui/CartScreen.kt': `package shop.ui

import androidx.compose.runtime.*
import androidx.compose.material3.Text
import shop.data.Cart
import shop.data.Item as Thing

@Composable
fun CartScreen(model: CartModel = viewModel(), onPay: () -> Unit) {
    val state by model.state.collectAsState()
    var open by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { model.load() }
    Column(modifier = Modifier.padding(8.dp)) {
        Text(text = "Your cart")
        if (open) {
            LazyColumn {
                items(state.cart.items) { item -> CartRow(item) { model.remove(item) } }
            }
        }
        Button(onClick = { open = !open }) { Text("Open") }
    }
}

@Composable
private fun CartRow(item: Thing, onRemove: () -> Unit) {
    Text(item.label)
}

@Preview
@Composable
private fun RowPreview() { CartRow(Thing("a", 1)) {} }
`,
  'ui/CartModel.kt': `package shop.ui

import shop.data.*

data class CartState(val cart: Cart = Cart(), val isPaid: Boolean = false)

@HiltViewModel
class CartModel @Inject constructor(private val store: CartStore) : ViewModel() {
    private val _state = MutableStateFlow(CartState())
    val state = _state.asStateFlow()

    fun load() {
        viewModelScope.launch {
            val cart = store.find(1) ?: return@launch
            _state.update { it.copy(cart = cart) }
            with(cart) { check(3) }
        }
    }
    fun remove(item: Item) { _state.value.cart.remove(item) }
}
`,
  'data/Cart.kt': `package shop.data

class Cart(val items: MutableList<Item> = mutableListOf()) {
    val total: Int get() = items.filter { !it.isFree }.sumOf { it.price }
    fun remove(item: Item) { items.remove(item) }
    fun check(most: Int): Boolean = total < most

    companion object {
        const val MOST = 20
        fun full(): Cart = Cart()
    }
}
data class Item(val name: String, val price: Int) { val isFree get() = price == 0 }
val Item.label: String get() = name.shout()
private fun String.shout() = uppercase()
`,
  'data/Store.kt': `package shop.data

interface CartStore { suspend fun find(id: Int): Cart? }

class FileStore : CartStore {
    override suspend fun find(id: Int): Cart? {
        if (id > Cart.MOST) throw IllegalArgumentException("no such cart")
        return Cart.full()
    }
}
`,
};

describe('Kotlin', () => {
  it('finds composables, classes, extensions and what is worked out', async () => {
    expect(await boxesOf(app)).toEqual([
      'class data/Cart.kt#Cart',
      'method data/Cart.kt#Cart.total',
      'method data/Cart.kt#Cart.remove',
      'method data/Cart.kt#Cart.check',
      'value data/Cart.kt#Cart.MOST',
      'method data/Cart.kt#Cart.full',
      'class data/Cart.kt#Item',
      'method data/Cart.kt#Item.isFree',
      'method data/Cart.kt#Item.label',
      'method data/Cart.kt#String.shout',
      'type data/Store.kt#CartStore',
      'class data/Store.kt#FileStore',
      'method data/Store.kt#FileStore.find',
      'class ui/CartModel.kt#CartState',
      'class ui/CartModel.kt#CartModel',
      'method ui/CartModel.kt#CartModel.load',
      'method ui/CartModel.kt#CartModel.remove',
      'component ui/CartScreen.kt#CartScreen',
      'component ui/CartScreen.kt#CartRow',
      'component ui/CartScreen.kt#RowPreview',
    ]);
  });
  it('follows calls through packages, view models, flows and lambdas', async () => {
    expect(await wiresOf(app)).toEqual([
      'data/Cart.kt#Cart.check uses data/Cart.kt#Cart.total',
      'data/Cart.kt#Cart.full creates data/Cart.kt#Cart',
      'data/Cart.kt#Cart.total uses data/Cart.kt#Item.isFree',
      'data/Cart.kt#Item.label calls data/Cart.kt#String.shout',
      'data/Store.kt#FileStore extends data/Store.kt#CartStore',
      'data/Store.kt#FileStore.find calls data/Cart.kt#Cart.full',
      'data/Store.kt#FileStore.find uses data/Cart.kt#Cart.MOST',
      'ui/CartModel.kt#CartModel creates ui/CartModel.kt#CartState',
      'ui/CartModel.kt#CartModel.load calls data/Cart.kt#Cart.check',
      'ui/CartModel.kt#CartModel.load calls data/Store.kt#FileStore.find ?',
      'ui/CartModel.kt#CartModel.remove calls data/Cart.kt#Cart.remove',
      'ui/CartScreen.kt#CartRow uses data/Cart.kt#Item.label',
      'ui/CartScreen.kt#CartScreen calls ui/CartModel.kt#CartModel.load',
      'ui/CartScreen.kt#CartScreen calls ui/CartModel.kt#CartModel.remove',
      'ui/CartScreen.kt#CartScreen renders ui/CartScreen.kt#CartRow',
      'ui/CartScreen.kt#RowPreview creates data/Cart.kt#Item',
      'ui/CartScreen.kt#RowPreview renders ui/CartScreen.kt#CartRow',
    ]);
  });
  it('says what a function is', async () => {
    const project = readProject(app);
    const graph = await project.service.get();
    expect(graph.symbols['ui/CartScreen.kt#CartRow']).toMatchObject({
      kind: 'component',
      exported: false,
      signature: 'private fun CartRow(item: Thing, onRemove: () -> Unit)',
    });
    expect(graph.symbols['data/Store.kt#FileStore.find']).toMatchObject({ async: true, returns: 'Cart?' });
    expect(graph.files['ui/CartScreen.kt']?.packages).toEqual([
      'androidx.compose.material3',
      'androidx.compose.runtime',
    ]);
    expect(say(await project.service.parts('ui/CartScreen.kt#CartScreen'))).toEqual([
      'input: Take model and onPay',
      'step: Work out state and open',
      '  step: Work out state',
      '  step: Start with open at false',
      'step: Load the model',
      'markup: Show "Your cart", a cart row for each of them and a button',
      '  markup: Show "Your cart"',
      '  choice: If it is open',
      '    loop: Go through cart items',
      '      markup: Show the cart row',
      '  markup: Show a button',
      '    markup: Show "Open"',
    ]);
    expect(say(await project.service.parts('ui/CartModel.kt#CartModel.load'))).toEqual([
      'step: Work out cart',
      'check: Stop if cart is missing',
      'step: Update the state',
      '  step: Copy the cart',
      'step: Check 3',
    ]);
    expect(say(await project.service.parts('data/Store.kt#FileStore.find'))).toEqual([
      'input: Take ID',
      'error: Stop with an error if ID is more than most',
      '  error: Stop with an error: no such cart',
      'output: Give back the result',
    ]);
  });
  it('makes no wire when it is only a guess, or comes from a library', async () => {
    const wires = await wiresOf({
      'a.kt': `package one
import other.Thing
class A {
    fun go(x: Unknown, all: List<Int>) {
        x.render(); all.sweep(); all.add(1); Thing().render()
        "a".trim()
        fun inner() {}
    }
}
`,
      'b.kt': 'package two\nclass B { fun render() {}\n fun sweep() {}\n fun add(a: Int) {} }\nclass Thing\n',
      'c.kt': 'package three\nclass C { fun render() {}\n fun x() { inner() } }\n',
    });
    expect(wires).toEqual([]);
  });
  it('gets past words that are only sometimes words of the language', async () => {
    const text = `package a
enum class State(val word: String) { OPEN("open"), NEW("new"); fun next() = OPEN }
sealed interface Answer<out T> {
    data class Ok<T>(val data: T) : Answer<T>
    data object None : Answer<Nothing>
}
annotation class Single(val binds: Array<KClass<*>> = [], val value: Boolean = false)
fun <T : Any> List<T>.payAll(vararg xs: Int, block: (T) -> Unit = {}) where T : Payer { forEach { block(it) } }
fun Cart?.orNone(): Cart = this ?: Cart()
fun go(open: Boolean, data: Int) {
    val value = open
    val inner = data
    run { override() }
    listOf(suspend { go(open, 1) })
    val store by inject<Store>()
    get("/carts") { go(open, 2) }
    when (val x = value) { true -> go(!open, inner); else -> {} }
}
`;
    const graph = await readProject({ 'a.kt': text }).service.get();
    expect(graph.files['a.kt']?.problem).toBeUndefined();
    expect(Object.keys(graph.symbols)).toContain('a.kt#List.payAll');
    expect(Object.keys(graph.symbols)).toContain('a.kt#Cart.orNone');
  });

  it('sees what was split through a check on it', async () => {
    const { service } = readProject({
      'Row.kt':
        'fun parse(row: String): Bus? {\n  val (line, stop) = row.split(",").takeIf { it.size == 2 } ?: return null\n  return Bus(line, stop)\n}\n',
    });
    const labels = (await service.parts('Row.kt#parse')).map((part) => part.label);
    expect(labels).toContain('Split row into line and stop');
  });
});
