-- Runs when you press Play in Studio, and never in the published game.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local Points = require(ReplicatedStorage.Shared.Points)

local function test()
	assert(Points.forStep(1) == 1, "an ordinary step gives one point")
	assert(Points.forStep(5) == 10, "every fifth step gives ten")
	print("Points: the test passed")
end

if RunService:IsStudio() then
	test()
end
