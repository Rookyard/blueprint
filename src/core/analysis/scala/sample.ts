import type { Sample } from '../sample';

export const sample: Sample = {
  files: {
    'build.sbt': `name := "shop"\n`,
    'src/main/scala/shop/Main.scala': `package shop

import shop.teas.{Shelf, Tin}

object Main {
  def main(args: Array[String]): Unit = {
    val shelf = new Shelf()
    shelf.add(Tin("Sencha", 3))
    println(shelf.total)
  }
}
`,
    'src/main/scala/shop/teas/Shelf.scala': `package shop.teas

import scala.collection.mutable.ListBuffer

/** Where the teas stand. There can be many. */
class Shelf {
  private val tins = ListBuffer[Tin]()

  def total: Int = tins.map(_.cups).sum

  /** Puts one more on it. */
  def add(tin: Tin): Unit = {
    if (tin.grams == 0) {
      return
    }
    tins.append(tin)
  }
}

case class Tin(name: String, grams: Int) {
  def cups: Int = grams / 2
}
`,
  },
  boxes: {
    'src/main/scala/shop/Main.scala#Main': { kind: 'class', exported: true },
    'src/main/scala/shop/Main.scala#Main.main': { kind: 'method', name: 'main' },
    'src/main/scala/shop/teas/Shelf.scala#Shelf': { kind: 'class', doc: 'Where the teas stand.' },
    'src/main/scala/shop/teas/Shelf.scala#Shelf.total': { kind: 'method', returns: 'Int' },
    'src/main/scala/shop/teas/Shelf.scala#Shelf.add': {
      kind: 'method',
      name: 'add',
      doc: 'Puts one more on it.',
      parentId: 'src/main/scala/shop/teas/Shelf.scala#Shelf',
      params: [{ name: 'tin', type: 'Tin' }],
      signature: 'def add(tin: Tin): Unit',
    },
    'src/main/scala/shop/teas/Shelf.scala#Tin': { kind: 'class' },
    'src/main/scala/shop/teas/Shelf.scala#Tin.cups': { kind: 'method', signature: 'def cups: Int' },
  },
  wires: [
    'src/main/scala/shop/Main.scala#Main.main calls src/main/scala/shop/teas/Shelf.scala#Shelf.add',
    'src/main/scala/shop/Main.scala#Main.main creates src/main/scala/shop/teas/Shelf.scala#Shelf',
    'src/main/scala/shop/Main.scala#Main.main creates src/main/scala/shop/teas/Shelf.scala#Tin',
    'src/main/scala/shop/Main.scala#Main.main uses src/main/scala/shop/teas/Shelf.scala#Shelf.total',
    'src/main/scala/shop/teas/Shelf.scala#Shelf.total uses src/main/scala/shop/teas/Shelf.scala#Tin.cups',
  ],
  edit: {
    path: 'src/main/scala/shop/teas/Shelf.scala',
    from: 'tin.grams == 0',
    to: 'tin.grams < 2',
    touched: ['Shelf.add'],
  },
  half: {
    path: 'src/main/scala/shop/teas/Shelf.scala',
    from: 'if (tin.grams == 0)',
    to: 'if (tin.grams == (',
  },
  parts: {
    id: 'src/main/scala/shop/teas/Shelf.scala#Shelf.add',
    are: ['input: Take tin', 'check: Stop if tin grams is 0', 'step: Add tin to tins'],
  },
  many: (i, others) => ({
    path: `src/part${i % 40}/Thing${i}.scala`,
    text: `package part${i % 40}

${others.map((n) => `import part${n % 40}.Thing${n}`).join('\n')}

/** Thing number ${i}. */
class Thing${i}(val name: String, private var count: Int) {
  def twice: Int = count * 2
  def grow(by: Int): Int = { count += by; check() }
  private def check(): Int = count
}
object Thing${i} {
  def make(count: Int): Thing${i} = {
    val own = new Thing${i}("a", count)
    ${others.map((n) => `val t${n} = Thing${n}.make(count + 1)\n    own.grow(t${n}.twice)`).join('\n    ')}
    own
  }
}
`,
  }),
};
