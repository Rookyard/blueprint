extends SceneTree

const Words := preload("res://words.gd")


func _init() -> void:
	var words := Words.count_words("The boat, the tide and the boat")
	var right: bool = words[0].text == "the" and words[0].count == 3 and words[1].text == "boat"
	print("The most used word comes first" if right else "The words are in the wrong order")
	quit(0 if right else 1)
