extends VBoxContainer

const Words := preload("res://words.gd")

@onready var text: LineEdit = $Text
@onready var words: Label = $Words


func _ready() -> void:
	text.text_changed.connect(show_words)
	show_words(text.text)


func show_words(written: String) -> void:
	var lines := PackedStringArray()
	for word in Words.count_words(written).slice(0, 5):
		lines.append("%s: %d" % [word.text, word.count])
	words.text = "\n".join(lines)
