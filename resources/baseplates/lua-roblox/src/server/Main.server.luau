local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Points = require(ReplicatedStorage.Shared.Points)

local WAIT = 1
local pad = workspace:WaitForChild("Pad")
local steps = {}
local lastStep = {}

local function addScore(player)
	local stats = Instance.new("Folder")
	stats.Name = "leaderstats"
	local score = Instance.new("IntValue")
	score.Name = "Points"
	score.Parent = stats
	stats.Parent = player
	steps[player] = 0
end

local function forget(player)
	steps[player] = nil
	lastStep[player] = nil
end

local function onStep(part)
	local player = Players:GetPlayerFromCharacter(part.Parent)
	if not player or not steps[player] or os.clock() - (lastStep[player] or 0) < WAIT then
		return
	end
	lastStep[player] = os.clock()
	steps[player] += 1
	player.leaderstats.Points.Value += Points.forStep(steps[player])
end

Players.PlayerAdded:Connect(addScore)
Players.PlayerRemoving:Connect(forget)
for _, player in Players:GetPlayers() do
	addScore(player)
end
pad.Touched:Connect(onStep)
