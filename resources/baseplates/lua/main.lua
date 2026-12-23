local words = require("words")

local function report(text)
  for i, word in ipairs(words.count(text)) do
    if i > 3 then
      break
    end
    print(string.format("%-12s %d", word.text, word.count))
  end
end

local given = table.concat(arg, " ")
report(given ~= "" and given or "The boat, the tide and the boat")
