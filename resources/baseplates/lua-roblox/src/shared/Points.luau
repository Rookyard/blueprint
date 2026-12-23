--!strict
local Points = {}

local BONUS_EVERY = 5

local function isBonus(steps: number): boolean
	return steps % BONUS_EVERY == 0
end

--- What the player gets for this step, counted from 1.
function Points.forStep(steps: number): number
	if isBonus(steps) then
		return 10
	end
	return 1
end

return Points
