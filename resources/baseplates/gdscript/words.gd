extends RefCounted


static func split_words(text: String) -> PackedStringArray:
	var letters := RegEx.create_from_string("[\\p{L}\\p{N}']+")
	var found := PackedStringArray()
	for hit in letters.search_all(text.to_lower()):
		found.append(hit.get_string())
	return found


static func more_used(a: Dictionary, b: Dictionary) -> bool:
	if a.count == b.count:
		return a.text < b.text
	return a.count > b.count


## Every word and how often it's there, the most used first.
static func count_words(text: String) -> Array:
	var counts := {}
	for word in split_words(text):
		counts[word] = counts.get(word, 0) + 1
	var list := []
	for word in counts:
		list.append({"text": word, "count": counts[word]})
	list.sort_custom(more_used)
	return list
