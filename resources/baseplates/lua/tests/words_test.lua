local words = require("words")

local list = words.count("The boat, the tide and the boat")
assert(list[1].text == "the" and list[1].count == 3, "the most used word comes first")
assert(list[2].text == "boat" and list[2].count == 2, "the next one comes second")
print("The most used word comes first")
