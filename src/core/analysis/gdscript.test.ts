import { describe, expect, it } from 'vitest';
import type { Part } from '../../shared';
import { readProject, wiresOf } from './testing';

const game = {
  'project.godot': `config_version=5

[autoload]

Global="*res://autoload/global.gd"
Music="*res://autoload/music.tscn"

[display]
`,
  'autoload/global.gd': `extends Node

signal score_changed(score: int)
var score: int = 0:
	set(value):
		score = value
		score_changed.emit(score)

func add_score(by: int) -> void:
	score += by
`,
  'autoload/music.tscn': `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://autoload/music.gd" id="1_ab"]

[node name="Music" type="Node"]
script = ExtResource("1_ab")
`,
  'autoload/music.gd': 'extends Node\nfunc start(): pass\n',
  'player/player.gd': `## What the person moves.
class_name Player
extends CharacterBody2D

signal died
enum State { IDLE, RUN }
const SPEED := 300.0
const BulletScene = preload("res://bullet/bullet.tscn")
const Trail = preload("../trail.gd")

@export var health: int = 3
@onready var gun: Gun = $%Gun
var state := State.IDLE
var bullets: Array[Bullet] = []

func _ready() -> void:
	died.connect(_on_died)
	Global.score_changed.connect(_on_score)
	Music.start()

func _physics_process(delta: float) -> void:
	match state:
		State.IDLE:
			velocity.x = 0
		State.RUN when health > 0:
			velocity.x = SPEED
	for bullet in bullets:
		bullet.move(delta)
	if Input.is_action_just_pressed("shoot"):
		shoot()
	elif health <= 0:
		die()
	else:
		move_and_slide()

func shoot() -> void:
	var bullet := BulletScene.instantiate()
	bullet.launch(gun.angle())
	bullets.append(bullet)
	Trail.new().draw_behind(bullet)
	add_child(bullet)

func hurt(by: int = 1) -> bool:
	if health <= 0:
		return false
	health -= by
	return true

func die() -> void:
	died.emit()
	await get_tree().create_timer(1.0).timeout
	queue_free()

func _on_died() -> void:
	Global.add_score(-10)

func _on_score(score: int) -> void: print(score)
`,
  'player/gun.gd': 'class_name Gun\nextends Node2D\n\nfunc angle() -> float:\n\treturn rotation\n',
  'trail.gd': 'extends Line2D\n\nfunc draw_behind(what: Node2D) -> void:\n\tadd_point(what.position)\n',
  'bullet/bullet.tscn': `[gd_scene load_steps=3 format=3 uid="uid://x"]

[ext_resource type="Texture2D" path="res://bullet/bullet.png" id="1_t"]
[ext_resource type="Script" uid="uid://y" path="res://bullet/bullet.gd" id="2_s"]

[node name="Bullet" type="Area2D"]
z_index = 2
script = ExtResource("2_s")

[node name="Sprite" type="Sprite2D" parent="."]
texture = ExtResource("1_t")
`,
  'bullet/bullet.gd': `class_name Bullet extends Area2D

func launch(angle: float) -> void:
	rotation = angle

func move(delta: float) -> void:
	position += delta * Vector2.RIGHT

func _on_body_entered(body: Node) -> void:
	if body is Player:
		body.hurt(2)
`,
};

describe('GDScript', () => {
  it('makes a box of every script, by its class name or by its file', async () => {
    const graph = await readProject(game).service.get();
    for (const file of Object.values(graph.files)) expect(file.problem, file.path).toBeUndefined();
    const classes = Object.values(graph.symbols).filter((box) => box.kind === 'class');
    expect(classes.map((box) => `${box.name}: ${box.signature}`).sort()).toEqual([
      'Bullet: class Bullet extends Area2D',
      'Gun: class Gun extends Node2D',
      'Player: class Player extends CharacterBody2D',
      'global: class global extends Node',
      'music: class music extends Node',
      'trail: class trail extends Line2D',
    ]);
    expect(graph.symbols['player/player.gd#Player']?.doc).toBe('What the person moves.');
    expect(graph.symbols['player/player.gd#Player.die']?.async).toBe(true);
  });

  it('follows classes, singletons, scenes to their script, and signals', async () => {
    const wires = (await wiresOf(game)).map((wire) => wire.replaceAll(/\w+\/(?=\w+\.gd)/g, ''));
    expect(wires).toMatchInlineSnapshot(`
      [
        "global.gd#global uses global.gd#global.score_changed",
        "player.gd#Player._on_died calls global.gd#global.add_score",
        "player.gd#Player._physics_process calls bullet.gd#Bullet.move",
        "player.gd#Player._physics_process calls player.gd#Player.die",
        "player.gd#Player._physics_process calls player.gd#Player.shoot",
        "player.gd#Player._physics_process uses player.gd#Player.SPEED",
        "player.gd#Player._ready calls music.gd#music.start",
        "player.gd#Player._ready uses global.gd#global.score_changed",
        "player.gd#Player._ready uses player.gd#Player._on_died",
        "player.gd#Player._ready uses player.gd#Player._on_score",
        "player.gd#Player._ready uses player.gd#Player.died",
        "player.gd#Player.die uses player.gd#Player.died",
        "player.gd#Player.shoot calls bullet.gd#Bullet.launch",
        "player.gd#Player.shoot calls gun.gd#Gun.angle",
        "player.gd#Player.shoot calls trail.gd#trail.draw_behind",
        "player.gd#Player.shoot creates bullet.gd#Bullet",
        "player.gd#Player.shoot creates trail.gd#trail",
      ]
    `);
  });

  it('says a function in plain words', async () => {
    const { service } = readProject(game);
    await service.get();
    const said = (parts: Part[], deep = ''): string[] =>
      parts.flatMap((part) => [`${deep}${part.label}`, ...said(part.children, `${deep}  `)]);
    expect(said(await service.parts('player/player.gd#Player'))).toMatchInlineSnapshot(`
      [
        "Died",
        "State",
        "Speed",
        "Remember health, gun and state",
        "Remember bullets",
        "When it and everything in it is there",
        "With every step of the physics",
        "Shoot",
        "Hurt",
        "Die",
        "On died",
        "On score",
      ]
    `);
    expect(said(await service.parts('player/player.gd#Player._physics_process'))).toMatchInlineSnapshot(`
      [
        "Take delta",
        "Choose by state",
        "  When it's idle: set velocity x to 0",
        "  When it's run: set velocity x to speed",
        "For each bullet",
        "  Move the bullet",
        "Choose between 3 ways",
        "  If input is action just pressed, run shoot",
        "  If health is 0 or less, run die",
        "  Otherwise, move and slide",
      ]
    `);
    expect(said(await service.parts('player/player.gd#Player.shoot'))).toMatchInlineSnapshot(`
      [
        "Make bullet",
        "Launch the bullet",
        "Add bullet to bullets",
        "Draw the behind",
        "Add the child",
      ]
    `);
    expect(said(await service.parts('player/player.gd#Player.die'))).toMatchInlineSnapshot(`
      [
        "Tell everyone: died",
        "Wait 1 s",
        "Take it off the screen",
      ]
    `);
  });
});
