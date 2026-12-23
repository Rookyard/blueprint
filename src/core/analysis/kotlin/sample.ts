import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'src/main/kotlin/shop/Main.kt': `package shop

import shop.teas.Shelf
import shop.teas.Tin

fun main() {
    val shelf = Shelf()
    shelf.add(Tin("Sencha", 3))
    println(shelf.total)
}
`,
    'src/main/kotlin/shop/teas/Shelf.kt': `package shop.teas

/** Where the teas stand. There can be many. */
class Shelf {
    private val tins = mutableListOf<Tin>()

    val total: Int
        get() = tins.sumOf { it.cups() }

    /** Puts one more on it. */
    fun add(tin: Tin) {
        if (tin.grams == 0) {
            return
        }
        tins.add(tin)
    }
}

data class Tin(val name: String, val grams: Int)

fun Tin.cups(): Int = grams / 2
`,
  },
  boxes: {
    'src/main/kotlin/shop/Main.kt#main': { kind: 'function', exported: true },
    'src/main/kotlin/shop/teas/Shelf.kt#Shelf': { kind: 'class', doc: 'Where the teas stand.' },
    'src/main/kotlin/shop/teas/Shelf.kt#Shelf.total': { kind: 'method', returns: 'Int' },
    'src/main/kotlin/shop/teas/Shelf.kt#Shelf.add': {
      kind: 'method',
      name: 'add',
      doc: 'Puts one more on it.',
      parentId: 'src/main/kotlin/shop/teas/Shelf.kt#Shelf',
      params: [{ name: 'tin', type: 'Tin' }],
      signature: 'fun add(tin: Tin)',
    },
    'src/main/kotlin/shop/teas/Shelf.kt#Tin': { kind: 'class' },
    'src/main/kotlin/shop/teas/Shelf.kt#Tin.cups': {
      kind: 'method',
      name: 'cups',
      parentId: 'src/main/kotlin/shop/teas/Shelf.kt#Tin',
      signature: 'fun Tin.cups(): Int',
    },
  },
  wires: [
    'src/main/kotlin/shop/Main.kt#main calls src/main/kotlin/shop/teas/Shelf.kt#Shelf.add',
    'src/main/kotlin/shop/Main.kt#main creates src/main/kotlin/shop/teas/Shelf.kt#Shelf',
    'src/main/kotlin/shop/Main.kt#main creates src/main/kotlin/shop/teas/Shelf.kt#Tin',
    'src/main/kotlin/shop/Main.kt#main uses src/main/kotlin/shop/teas/Shelf.kt#Shelf.total',
    'src/main/kotlin/shop/teas/Shelf.kt#Shelf.total calls src/main/kotlin/shop/teas/Shelf.kt#Tin.cups',
  ],
  edit: {
    path: 'src/main/kotlin/shop/teas/Shelf.kt',
    from: 'tin.grams == 0',
    to: 'tin.grams < 2',
    touched: ['Shelf.add'],
  },
  half: { path: 'src/main/kotlin/shop/teas/Shelf.kt', from: 'if (tin.grams == 0)', to: 'if (tin.grams == (' },
  parts: {
    id: 'src/main/kotlin/shop/teas/Shelf.kt#Shelf.add',
    are: ['input: Take tin', 'check: Stop if tin grams is 0', 'step: Add tin to tins'],
  },
  many: (i, others) => ({
    path: `src/part${i % 40}/Thing${i}.kt`,
    text: `package part${i % 40}

${others.map((n) => `import part${n % 40}.Thing${n}\nimport part${n % 40}.make${n}`).join('\n')}

/** Thing number ${i}. */
class Thing${i}(val name: String, private var count: Int) {
    val twice: Int get() = count * 2
    fun grow(by: Int): Int { count += by; return check() }
    private fun check(): Int = count
}
fun make${i}(count: Int): Thing${i} {
    val own = Thing${i}("a", count)
    ${others.map((n) => `val t${n} = make${n}(count + 1)\n    own.grow(t${n}.twice)`).join('\n    ')}
    return own
}
`,
  }),
};
