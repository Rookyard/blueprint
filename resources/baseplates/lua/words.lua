local words = {}

local function split(text)
  local found = {}
  for word in text:lower():gmatch("[%w']+") do
    found[#found + 1] = word
  end
  return found
end

local function by_count(a, b)
  if a.count ~= b.count then
    return a.count > b.count
  end
  return a.text < b.text
end

--- Every word and how often it's there, the most used first.
function words.count(text)
  local counts, list = {}, {}
  for _, word in ipairs(split(text)) do
    if not counts[word] then
      counts[word] = { text = word, count = 0 }
      list[#list + 1] = counts[word]
    end
    counts[word].count = counts[word].count + 1
  end
  table.sort(list, by_count)
  return list
end

return words
