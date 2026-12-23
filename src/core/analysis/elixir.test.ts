import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { readProject, wiresOf } from './testing';

const shop = {
  'mix.exs': 'defmodule Shop.MixProject do\n  use Mix.Project\nend\n',
  'lib/shop/cart.ex': `defmodule Shop.Cart do
  @moduledoc """
  What someone wants to buy. Nothing is paid yet.
  """
  use GenServer
  alias Shop.{Money, Tea}
  import Shop.Helpers, only: [round_up: 1]
  require Logger

  @behaviour Shop.Holder
  @most 20
  @type t :: %__MODULE__{}
  defstruct owner: nil, teas: []

  @doc "Puts one more in."
  @spec add(t, Tea.t()) :: t
  def add(%__MODULE__{teas: teas} = cart, %Tea{} = tea) when length(teas) < @most do
    %{cart | teas: [tea | teas]}
  end

  def add(cart, _tea), do: cart

  def total(cart, opts \\\\ []) do
    cart.teas
    |> Enum.reject(&is_nil/1)
    |> Enum.map(&Tea.price/1)
    |> Enum.map(fn price -> discount(price, opts) end)
    |> round_up()
    |> Money.new(:eur)
  end

  defp discount(price, _), do: price

  @impl true
  def hold(cart), do: Shop.Unknown.hold(cart)

  @impl true
  def handle_call({:add, tea}, _from, state) do
    case Tea.check(tea) do
      {:ok, good} ->
        {:reply, :ok, add(state, good)}

      {:error, reason} ->
        Logger.warning("no #{Tea.label(reason)}")
        {:reply, :error, state}
    end
  end

  def handle_call(:total, _from, state), do: {:reply, total(state), state}

  def load(id) do
    with {:ok, cart} <- fetch(id),
         {:ok, teas} <- Tea.all(cart) do
      {:ok, %{cart | teas: teas}}
    else
      {:error, _} -> {:error, :missing}
    end
  end

  def fetch(total), do: {:ok, total}
  defdelegate size(cart), to: Shop.Helpers
end
`,
  'lib/shop/tea.ex': `defmodule Shop.Tea do
  defstruct [:name, :price]
  def price(%__MODULE__{price: price}), do: price
  def check(tea), do: {:ok, tea}
  def label(tea), do: to_string(tea)
  def all(_), do: {:ok, [%__MODULE__{name: "Sencha"}]}
end

defprotocol Shop.Priced do
  def cost(thing)
end

defimpl Shop.Priced, for: Shop.Tea do
  def cost(tea), do: Shop.Tea.price(tea)
end
`,
  'lib/shop/helpers.ex': `defmodule Shop.Helpers do
  def round_up(all), do: Enum.sum(all)
  def size(cart), do: length(cart.teas)
  def cost(thing), do: Shop.Priced.cost(thing)
end

defmodule Shop.Holder do
  @callback hold(term) :: term
end
`,
  'lib/shop_web/router.ex': `defmodule ShopWeb.Router do
  use Phoenix.Router

  scope "/", ShopWeb do
    pipe_through :browser
    get "/teas", TeaController, :index
    live "/cart", CartLive
  end
end
`,
  'lib/shop_web/tea_controller.ex': `defmodule ShopWeb.TeaController do
  use Phoenix.Controller
  def index(conn, _params), do: render(conn, :index, teas: Shop.Tea.all(nil))
end
`,
  'lib/shop_web/cart_live.ex': `defmodule ShopWeb.CartLive do
  use Phoenix.LiveView
  import ShopWeb.Parts
  alias ShopWeb.Icons

  def mount(_params, _session, socket), do: {:ok, assign(socket, cart: Shop.Cart.load(1))}

  def render(assigns) do
    ~H"""
    <.button phx-click="add">Add {label(@cart)}</.button>
    <Icons.cup size="3" />
    """
  end

  defp label(cart), do: cart.owner
end
`,
  'lib/shop_web/parts.ex': `defmodule ShopWeb.Parts do
  use Phoenix.Component
  def button(assigns), do: ~H"<button><%= render_slot(@inner_block) %></button>"
end

defmodule ShopWeb.Icons do
  def cup(assigns), do: ~H"<svg />"
end
`,
};

describe('Elixir', () => {
  it('makes one box of all clauses, and tells how many things a function takes', async () => {
    const files = {
      'a.ex': `defmodule A do
  def go(nil), do: 0
  # Everything else.
  def go(n) when n > 1 do
    go(n, 1)
  end
  def go(n, by), do: n + by
  def start, do: go(3)
end
`,
    };
    const graph = await readProject(files).service.get();
    const boxes = Object.values(graph.symbols).filter((box) => box.kind === 'method');
    expect(boxes.map((box) => [box.id, box.range.start.line, box.range.end.line])).toEqual([
      ['a.ex#A.go', 2, 6],
      ['a.ex#A.go~2', 7, 7],
      ['a.ex#A.start', 8, 8],
    ]);
    expect(await wiresOf(files)).toEqual(['a.ex#A.go calls a.ex#A.go~2', 'a.ex#A.start calls a.ex#A.go']);
  });

  it('follows aliases, imports, pipes, captures, protocols, routes and what a page shows', async () => {
    const graph = await readProject(shop).service.get();
    for (const file of Object.values(graph.files)) expect(file.problem, file.path).toBeUndefined();
    const cart = graph.symbols['lib/shop/cart.ex#Shop.Cart'];
    expect(cart?.doc).toBe('What someone wants to buy.');
    expect(graph.symbols['lib/shop/cart.ex#Shop.Cart.discount']?.exported).toBe(false);
    expect(graph.symbols['lib/shop_web/parts.ex#ShopWeb.Icons.cup']?.kind).toBe('component');
    const wires = (await wiresOf(shop)).map((wire) => wire.replaceAll(/lib\/shop(_web)?\/\w+\.ex#/g, ''));
    expect(wires).toMatchInlineSnapshot(`
      [
        "Shop.Cart extends Shop.Holder",
        "Shop.Cart.handle_call calls Shop.Cart.add",
        "Shop.Cart.handle_call calls Shop.Cart.total",
        "Shop.Cart.handle_call calls Shop.Tea.check",
        "Shop.Cart.handle_call calls Shop.Tea.label",
        "Shop.Cart.load calls Shop.Cart.fetch",
        "Shop.Cart.load calls Shop.Tea.all",
        "Shop.Cart.total calls Shop.Cart.discount",
        "Shop.Cart.total calls Shop.Helpers.round_up",
        "Shop.Cart.total uses Shop.Tea.price",
        "Shop.Helpers.cost calls Shop.Tea.cost ?",
        "Shop.Tea.all creates Shop.Tea",
        "Shop.Tea.cost calls Shop.Tea.price",
        "ShopWeb.CartLive.mount calls Shop.Cart.load",
        "ShopWeb.CartLive.render calls ShopWeb.CartLive.label",
        "ShopWeb.CartLive.render renders ShopWeb.Icons.cup",
        "ShopWeb.CartLive.render renders ShopWeb.Parts.button",
        "ShopWeb.Router calls ShopWeb.CartLive.mount",
        "ShopWeb.Router calls ShopWeb.TeaController.index",
        "ShopWeb.TeaController.index calls Shop.Tea.all",
      ]
    `);
  });

  it('says a function in plain words', async () => {
    const { service } = readProject(shop);
    await service.get();
    const said = (parts: Part[], deep = ''): string[] =>
      parts.flatMap((part) => [`${deep}${part.label}`, ...said(part.children, `${deep}  `)]);
    const of = async (name: string) => said(await service.parts(`lib/shop/cart.ex#Shop.Cart.${name}`));
    expect(await of('add')).toMatchInlineSnapshot(`
      [
        "Take cart and tea",
        "Depending on whether length is less than most",
        "  If length is less than most, update the cart and give it back",
        "  Otherwise, give back cart",
      ]
    `);
    expect(await of('total')).toMatchInlineSnapshot(`
      [
        "Take cart and opts",
        "Reject the cart teas",
        "Map the price",
        "Map",
        "  Run discount",
        "Round up",
        "Make a money",
      ]
    `);
    expect(await of('handle_call')).toMatchInlineSnapshot(`
      [
        "Take tea, from and state",
        "Choose what to do",
        "  When it's add: choose by tea",
        "  When it's total: give back total",
      ]
    `);
    expect(await of('load')).toMatchInlineSnapshot(`
      [
        "Take ID",
        "Fetch ID",
        "Work out teas",
        "Update the cart and give it back",
        "If that fails, choose what to do",
        "  When it's error: make an error",
      ]
    `);
  });
});
