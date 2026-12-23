import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { boxesOf, readProject, wiresOf } from './testing';

const say = (parts: Part[], depth = 0): string[] =>
  parts.flatMap((part) => [
    `${'  '.repeat(depth)}${part.kind}: ${part.label}`,
    ...say(part.children, depth + 1),
  ]);

const shop = {
  'app/models/cart.rb': `class Cart < ApplicationRecord
  include Payable
  has_many :line_items, dependent: :destroy
  belongs_to :owner, class_name: "User"
  before_save :tidy
  scope :open, -> { where(open: true) }

  def total
    line_items.sum(&:price) + line_items.map { |item| item.discount }.sum
  end

  private

  def tidy = self.name = name.strip
end
`,
  'app/models/line_item.rb':
    'class LineItem < ApplicationRecord\n  def price; 1; end\n  def discount; 2; end\nend\n',
  'app/models/user.rb': 'class User < ApplicationRecord\n  def greet; end\nend\n',
  'app/models/concerns/payable.rb': `module Payable
  extend ActiveSupport::Concern
  def pay!
    PayJob.perform_later(self)
  end
end
`,
  'app/jobs/pay_job.rb':
    'class PayJob < ApplicationJob\n  def perform(cart)\n    Rails.logger.price(cart)\n  end\nend\n',
  'app/controllers/admin/carts_controller.rb': `module Admin
  class CartsController < ApplicationController
    before_action :set_cart, only: [:show]

    def index
      @carts = Cart.open.order(:id)
      @carts.each { |cart| cart.total }
    end

    def show
      @cart.pay!
      @cart.owner.greet
    end

    def create
      cart = Cart.create!(params[:cart])
      cart.total
    end

    private

    def set_cart
      @cart = Cart.find(params[:id])
    end
  end
end
`,
  'app/controllers/home_controller.rb':
    'class HomeController < ApplicationController\n  def index; end\nend\n',
  'config/routes.rb': `Rails.application.routes.draw do
  root 'home#index'
  namespace :admin do
    resources :carts, only: %i[index show]
    get 'new-cart', to: 'carts#create'
  end
end
`,
};

describe('Ruby', () => {
  it('follows Rails: routes, controllers, models, what belongs to them, concerns and jobs', async () => {
    expect(await wiresOf(shop)).toEqual([
      'app/controllers/admin/carts_controller.rb#Admin.CartsController uses app/controllers/admin/carts_controller.rb#Admin.CartsController.set_cart',
      'app/controllers/admin/carts_controller.rb#Admin.CartsController.create calls app/models/cart.rb#Cart.total',
      'app/controllers/admin/carts_controller.rb#Admin.CartsController.create creates app/models/cart.rb#Cart',
      'app/controllers/admin/carts_controller.rb#Admin.CartsController.index calls app/models/cart.rb#Cart.open',
      'app/controllers/admin/carts_controller.rb#Admin.CartsController.index calls app/models/cart.rb#Cart.total ?',
      'app/controllers/admin/carts_controller.rb#Admin.CartsController.set_cart uses app/models/cart.rb#Cart',
      'app/controllers/admin/carts_controller.rb#Admin.CartsController.show calls app/models/concerns/payable.rb#Payable.pay!',
      'app/controllers/admin/carts_controller.rb#Admin.CartsController.show calls app/models/user.rb#User.greet',
      'app/models/cart.rb#Cart extends app/models/concerns/payable.rb#Payable',
      'app/models/cart.rb#Cart uses app/models/cart.rb#Cart.tidy',
      'app/models/cart.rb#Cart uses app/models/line_item.rb#LineItem',
      'app/models/cart.rb#Cart uses app/models/user.rb#User',
      'app/models/cart.rb#Cart.total calls app/models/line_item.rb#LineItem.discount',
      'app/models/cart.rb#Cart.total calls app/models/line_item.rb#LineItem.price',
      'app/models/concerns/payable.rb#Payable.pay! calls app/jobs/pay_job.rb#PayJob.perform',
      'app/models/concerns/payable.rb#Payable.pay! uses app/jobs/pay_job.rb#PayJob',
      'config/routes.rb uses app/controllers/admin/carts_controller.rb#Admin.CartsController.create',
      'config/routes.rb uses app/controllers/admin/carts_controller.rb#Admin.CartsController.index',
      'config/routes.rb uses app/controllers/admin/carts_controller.rb#Admin.CartsController.show',
      'config/routes.rb uses app/controllers/home_controller.rb#HomeController.index',
    ]);
    const graph = await readProject(shop).service.get();
    expect(graph.symbols['app/models/cart.rb#Cart.tidy']?.exported).toBe(false);
    expect(graph.symbols['app/models/cart.rb#Cart.open']).toMatchObject({
      name: 'open',
      signature: 'scope :open',
    });
  });

  it('looks for constants from the inside out, and leaves what comes from gems alone', async () => {
    const wires = await wiresOf({
      'lib/shop.rb': `require 'json'
require 'faraday'
require 'shop/cart'
module Shop
  VERSION = '1'
  class Error < StandardError; end
  def self.start(names)
    cart = Cart.build(names)
    cart.add(1).add(2)
    ::Cart.new
    Shop::Deep::Cart.new.dig
    JSON.parse('').add(VERSION)
    raise Error, 'no' if names.empty?
  end
end
`,
      'lib/shop/cart.rb': `module Shop
  class Cart
    attr_accessor :gateway
    class << self
      def build(names)
        cart = new(names)
        names.each { cart.add(_1) }
        cart
      end
    end
    # @param log [Log]
    def initialize(names, log = nil)
      @names, @gateway = names, Gateway.new
      @log = log
    end
    def add(name)
      check(name)
      @log.shout
      self
    end
    alias_method :plus, :add
    def <<(name) = plus(name)
    protected def check(name); end
    class Gateway; end
  end
  class Log; def shout; end; end
end
`,
      'lib/shop/deep.rb':
        'class Shop::Deep::Cart < Shop::Cart\n  def dig = super\n  def add(name)\n    super\n  end\nend\n',
      'lib/cart.rb': 'class Cart; end\n',
    });
    expect(wires).toEqual([
      'lib/shop.rb#Shop.start calls lib/shop/cart.rb#Shop.Cart.add',
      'lib/shop.rb#Shop.start calls lib/shop/cart.rb#Shop.Cart.build',
      'lib/shop.rb#Shop.start calls lib/shop/deep.rb#Shop.Deep.Cart.dig',
      'lib/shop.rb#Shop.start creates lib/cart.rb#Cart',
      'lib/shop.rb#Shop.start creates lib/shop.rb#Shop.Error',
      'lib/shop.rb#Shop.start creates lib/shop/deep.rb#Shop.Deep.Cart',
      'lib/shop.rb#Shop.start uses lib/shop.rb#Shop.VERSION',
      'lib/shop/cart.rb#Shop.Cart.<< calls lib/shop/cart.rb#Shop.Cart.add',
      'lib/shop/cart.rb#Shop.Cart.add calls lib/shop/cart.rb#Shop.Cart.check',
      'lib/shop/cart.rb#Shop.Cart.add calls lib/shop/cart.rb#Shop.Log.shout',
      'lib/shop/cart.rb#Shop.Cart.build calls lib/shop/cart.rb#Shop.Cart.add',
      'lib/shop/cart.rb#Shop.Cart.build creates lib/shop/cart.rb#Shop.Cart',
      'lib/shop/cart.rb#Shop.Cart.initialize creates lib/shop/cart.rb#Shop.Cart.Gateway',
      'lib/shop/deep.rb#Shop.Deep.Cart extends lib/shop/cart.rb#Shop.Cart',
      'lib/shop/deep.rb#Shop.Deep.Cart.add calls lib/shop/cart.rb#Shop.Cart.add',
    ]);
  });

  it('follows tests to what they are about', async () => {
    const files = {
      'lib/cart.rb': 'class Cart\n  def total; end\n  def add(x); end\nend\n',
      'spec/cart_spec.rb': `require 'cart'
RSpec.describe Cart do
  subject(:cart) { described_class.new }
  let(:other) { Cart.new }
  def fill(cart) = cart.add(1)
  it 'adds up' do
    fill(cart)
    expect(cart.total).to eq 1
    other.add(2)
  end
end
`,
    };
    expect(await wiresOf(files)).toEqual([
      'spec/cart_spec.rb calls lib/cart.rb#Cart.add',
      'spec/cart_spec.rb calls lib/cart.rb#Cart.total',
      'spec/cart_spec.rb calls spec/cart_spec.rb#fill',
      'spec/cart_spec.rb creates lib/cart.rb#Cart',
    ]);
    const graph = await readProject(files).service.get();
    expect(graph.files['spec/cart_spec.rb']?.imports).toEqual(['lib/cart.rb']);
  });

  it('finds what is worth a box', async () => {
    expect(
      await boxesOf({
        'a.rb': `Point = Struct.new(:x, :y) do
  def far? = x > 9
end
LIMIT = 3
module Holds
  class Inner; end
  def self.go; LIMIT; end
end
class Empty; end
define_method(:made) { |a| a }
`,
      }),
    ).toEqual([
      'class a.rb#Point',
      'method a.rb#Point.far?',
      'value a.rb#LIMIT',
      'type a.rb#Holds',
      'class a.rb#Holds.Inner',
      'method a.rb#Holds.go',
      'class a.rb#Empty',
      'function a.rb#made',
    ]);
  });

  it('takes functions and classes apart', async () => {
    const project = readProject({
      'a.rb': `class Shelf
  attr_reader :teas, :name
  has_many :orders

  def restock(orders, mailer:)
    raise NoOrders, 'Nothing to do' if orders.empty?
    count = 0
    orders.each_with_index do |order, i|
      tea = find_tea(order.name)
      next unless tea
      @teas << tea
      count += 1
    end
    @log ||= Logger.new
    if count.zero?
      return
    elsif count > 100
      warn_someone
    else
      mailer.deliver(count)
    end
    case name
    when :green, :white then cool_down
    else warm_up
    end
    begin
      save!
    rescue IOError => e
      log_error(e)
    end
    puts "Added #{count}"
    names = teas.map { |tea| tea.name }
    count
  end

  def ready?
    teas.any? && !name.nil?
  end
end
`,
    });
    expect(say(await project.service.parts('a.rb#Shelf.restock'))).toMatchInlineSnapshot(`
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
        "step: Make log",
        "choice: Choose between 3 ways",
        "  choice: If count is 0",
        "  choice: If count is more than 100, warn the someone",
        "  choice: Otherwise, deliver the mailer",
        "choice: Choose by name",
        "  choice: When it's "green" or "white": run cool down",
        "  choice: Otherwise: warm up",
        "step: Save",
        "error: If that fails, log the error",
        "step: Print a message",
        "step: Go through teas as names",
        "output: Give back count",
      ]
    `);
    expect(say(await project.service.parts('a.rb#Shelf.ready?'))).toMatchInlineSnapshot(`
      [
        "output: Say if there are teas and name is there",
      ]
    `);
    expect(say(await project.service.parts('a.rb#Shelf'))).toMatchInlineSnapshot(`
      [
        "state: Remember orders and teas",
        "member: Restock",
        "member: Ready?",
      ]
    `);
  });
});
