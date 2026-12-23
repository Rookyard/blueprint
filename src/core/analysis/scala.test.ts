import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { boxesOf, readProject, wiresOf } from './testing';

const say = (parts: Part[], depth = 0): string[] =>
  parts.flatMap((part) => [
    `${'  '.repeat(depth)}${part.kind}: ${part.label}`,
    ...say(part.children, depth + 1),
  ]);

const app = {
  'Cart.scala': `package com.shop
package carts

import com.shop.data.{BaseService, CartStore, Item => Thing}
import scala.concurrent.{ExecutionContext, Future}
import cats.effect._
import Cart._

sealed trait Pay
object Pay {
  final case class Card(number: String) extends Pay
  case object Cash extends Pay
}

/** What someone wants to buy. */
final case class Cart(items: List[Thing] = Nil) {
  lazy val total: BigDecimal = items.filterNot(_.isFree).map(_.price).sum
  def add(item: Thing): Cart = copy(items = item :: items)
  def check(most: Int)(implicit ec: ExecutionContext): Boolean = total < most && items.size < Most
}

object Cart {
  val Most = 20
  private val secret = "x"
  def empty: Cart = Cart()
  implicit class Rich(val cart: Cart) extends AnyVal {
    def shout: String = cart.items.map(item => item.name).mkString
  }
}

class CartService @Inject()(store: CartStore, clock: Clock)(implicit ec: ExecutionContext) extends BaseService with Logging {
  def pay(id: Int, how: Pay): Future[Either[String, Cart]] =
    store.find(id).map {
      case Some(cart) if cart.check(3) =>
        how match {
          case Pay.Card(number) => Right(charge(cart, number))
          case Pay.Cash => Right(cart)
        }
      case Some(_) => Left("too much")
      case None => Left(s"no cart $id for \${clock.now}")
    }

  private def charge(cart: Cart, number: String): Cart = {
    val fee = cart.total * 2
    if (fee > 100) throw new IllegalArgumentException("too much")
    log(fee.toString)
    cart
  }

  def all(ids: Seq[Int]): Future[Unit] = {
    for {
      one <- store.find(1)
      two = one.map(_.add(Thing("a", 1)))
      _ <- store.save(two.get)
    } yield ()
  }
}
`,
  'Store.scala': `package com.shop.data

import com.shop.carts.Cart
import scala.concurrent.Future

trait CartStore {
  def find(id: Int): Future[Option[Cart]]
  def save(cart: Cart): Future[Unit]
  def close(): Unit = println("closed")
}
class FileStore extends CartStore {
  override def find(id: Int): Future[Option[Cart]] = {
    if (id > Cart.Most) return Future.successful(None)
    Future.successful(Some(Cart.empty))
  }
  override def save(cart: Cart): Future[Unit] = Future {
    val text = render(cart)
    write(text)
  }
  private def render(cart: Cart): String = cart.items.map(_.name).mkString(",")
  private def write(text: String): Unit = ()
}
case class Item(name: String, price: BigDecimal) { def isFree = price == 0 }
trait BaseService { def log(text: String): Unit = println(text) }
`,
};
/** Scala 3, where rows are only indented. */
const next = {
  ...app,
  'New.scala': `package com.shop.next

import com.shop.carts.Cart
import com.shop.data.*
import com.shop.next.given

enum Color(val word: String):
  case Red extends Color("red")
  case Green extends Color("green")

  def shout: String = word.toUpperCase

trait Show[A]:
  extension (a: A) def show: String

given Show[Cart] with
  extension (a: Cart) def show: String = a.items.toString

extension (cart: Cart)
  def cheap: Boolean = cart.total < 5
  def dear(by: Int): Boolean = !cart.cheap

def helper(count: Int): Int =
  var sum = 0
  for i <- 0 until count do
    sum += i
  while sum > 3 do sum -= 1
  sum

@main def run(name: String): Unit =
  val store = FileStore()
  val cart = Cart.empty.add(Item("a", 1))
  if cart.cheap then println(helper(3)) else store.save(cart)
  try store.close()
  catch case e: Exception => println(Color.Red.shout)
  finally println("done")

class Api(store: CartStore) extends App:
  val limit = 3
  def go(using c: Color): String =
    store.find(limit)
    c.shout
`,
};

describe('Scala', () => {
  it('finds classes, objects, traits and what they can do', async () => {
    expect(await boxesOf(app)).toEqual([
      'type Cart.scala#Pay',
      'class Cart.scala#Pay.Card',
      'class Cart.scala#Pay.Cash',
      'class Cart.scala#Cart',
      'method Cart.scala#Cart.add',
      'method Cart.scala#Cart.check',
      'value Cart.scala#Cart.Most',
      'method Cart.scala#Cart.empty',
      'class Cart.scala#Cart.Rich',
      'method Cart.scala#Cart.Rich.shout',
      'class Cart.scala#CartService',
      'method Cart.scala#CartService.pay',
      'method Cart.scala#CartService.charge',
      'method Cart.scala#CartService.all',
      'type Store.scala#CartStore',
      'method Store.scala#CartStore.close',
      'class Store.scala#FileStore',
      'method Store.scala#FileStore.find',
      'method Store.scala#FileStore.save',
      'method Store.scala#FileStore.render',
      'method Store.scala#FileStore.write',
      'class Store.scala#Item',
      'method Store.scala#Item.isFree',
      'type Store.scala#BaseService',
      'method Store.scala#BaseService.log',
    ]);
  });
  it('follows calls through packages, futures, cases and companions', async () => {
    expect(await wiresOf(app)).toEqual([
      'Cart.scala#Cart uses Store.scala#Item.isFree',
      'Cart.scala#Cart.check uses Cart.scala#Cart.Most',
      'Cart.scala#Cart.empty creates Cart.scala#Cart',
      'Cart.scala#CartService extends Store.scala#BaseService',
      'Cart.scala#CartService.all calls Store.scala#FileStore.find ?',
      'Cart.scala#CartService.all calls Store.scala#FileStore.save ?',
      'Cart.scala#CartService.all creates Store.scala#Item',
      'Cart.scala#CartService.charge calls Store.scala#BaseService.log',
      'Cart.scala#CartService.pay calls Cart.scala#Cart.check',
      'Cart.scala#CartService.pay calls Cart.scala#CartService.charge',
      'Cart.scala#CartService.pay calls Store.scala#FileStore.find ?',
      'Cart.scala#Pay.Card extends Cart.scala#Pay',
      'Cart.scala#Pay.Cash extends Cart.scala#Pay',
      'Store.scala#FileStore extends Store.scala#CartStore',
      'Store.scala#FileStore.find uses Cart.scala#Cart.Most',
      'Store.scala#FileStore.find uses Cart.scala#Cart.empty',
      'Store.scala#FileStore.save calls Store.scala#FileStore.render',
      'Store.scala#FileStore.save calls Store.scala#FileStore.write',
    ]);
  });
  it('reads Scala 3: enums, extensions, givens and rows without brackets', async () => {
    const project = readProject(next);
    const graph = await project.service.get();
    expect(Object.values(graph.files).map((file) => file.problem)).toEqual([undefined, undefined, undefined]);
    expect((await project.boxes()).filter((box) => box.includes('New.scala'))).toEqual([
      'type New.scala#Color',
      'method New.scala#Color.shout',
      'type New.scala#Show',
      'method New.scala#Cart.show',
      'method New.scala#Cart.cheap',
      'method New.scala#Cart.dear',
      'function New.scala#helper',
      'function New.scala#run',
      'class New.scala#Api',
      'method New.scala#Api.go',
    ]);
    expect((await project.wires()).filter((wire) => wire.startsWith('New.scala'))).toEqual([
      'New.scala#Api.go calls Store.scala#FileStore.find ?',
      'New.scala#Api.go uses New.scala#Color.shout',
      'New.scala#run calls Cart.scala#Cart.add',
      'New.scala#run calls New.scala#helper',
      'New.scala#run calls Store.scala#CartStore.close',
      'New.scala#run calls Store.scala#FileStore.save',
      'New.scala#run creates Store.scala#FileStore',
      'New.scala#run creates Store.scala#Item',
      'New.scala#run uses Cart.scala#Cart.empty',
      'New.scala#run uses New.scala#Cart.cheap',
    ]);
  });
  it('says what a function does', async () => {
    const { service } = readProject(next);
    expect(say(await service.parts('Cart.scala#CartService.pay'))).toEqual([
      'input: Take ID and how',
      'choice: Choose by store',
      "  choice: When it's some: choose by how",
      '  choice: When it\'s some: give back "too much"',
      '  choice: When it\'s nothing: give back "no cart ID for clock now"',
    ]);
    expect(say(await service.parts('Cart.scala#CartService.charge'))).toEqual([
      'input: Take cart and number',
      'step: Work out fee',
      'error: Stop with an error if fee is more than 100',
      '  error: Stop with an error: too much',
      'step: Log the fee',
      'output: Give back cart',
    ]);
    expect(say(await service.parts('Cart.scala#CartService.all'))).toEqual([
      'input: Take IDs',
      'step: Work out one',
      'step: Go through one as two',
      'step: Save the two',
    ]);
    expect(say(await service.parts('New.scala#helper'))).toEqual([
      'input: Take count',
      'step: Start with sum at 0',
      'loop: For each i',
      '  step: Add i to sum',
      'loop: Repeat while sum is more than 3',
      '  step: Take 1 off sum',
      'output: Give back sum',
    ]);
  });
  it('makes no wire when it is only a guess, or comes from a library', async () => {
    const wires = await wiresOf({
      'a.scala': `package one
import other.Thing
import Cart._
class A {
  def go(x: Unknown, all: List[Int]): Unit = {
    x.render(); all.sweep(); all.add(1); new Thing().render()
    log("a".trim)
  }
}
class Cart { def one = 1 }
object Cart { val Most = 1 }
`,
      'b.scala':
        'package two\nclass B { def render() = 1\n def sweep() = 2\n def add(a: Int) = 3 }\nclass Thing\n',
    });
    expect(wires).toEqual([]);
  });
});
