--!nonstrict
-- Point d'entrée serveur de Steal a Nugget.

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Locale = require(ReplicatedStorage.Shared.Locale)

local Server = script.Parent
local Net = require(Server.Net) -- crée les RemoteEvents en premier
local LightingSetup = require(Server.LightingSetup)
local MapBuilder = require(Server.MapBuilder)
local DataService = require(Server.DataService)
local BaseService = require(Server.BaseService)
local ConveyorService = require(Server.ConveyorService)
local StealService = require(Server.StealService)
local EconomyService = require(Server.EconomyService)
local EventService = require(Server.EventService)
local Monetization = require(Server.Monetization)
local SubscriptionService = require(Server.SubscriptionService)
local StatsService = require(Server.StatsService)
local AdminService = require(Server.AdminService)

LightingSetup.Apply()
local map = MapBuilder.Build()

BaseService.Init(map.Plots)
ConveyorService.Init(map.Conveyor)
StealService.Init()
EconomyService.Init()
EventService.Init()
Monetization.Init()
SubscriptionService.Init()
StatsService.Init()
AdminService.Init()
DataService.StartAutosave(120)

Net.SetLanguageEvent.OnServerEvent:Connect(function(player, lang)
	DataService.SetLanguage(player, lang)
end)

local function onCharacter(player, character)
	local plot = BaseService.GetPlot(player)
	BaseService.ApplyOwnerCollision(player, character)
	task.spawn(StealService.OnCharacter, player, character)
	if plot then
		local hrp = character:WaitForChild("HumanoidRootPart", 10)
		if hrp then
			task.wait() -- laisse le personnage s'initialiser
			character:PivotTo(plot.SpawnCF)
		end
	end
end

local function onPlayerAdded(player)
	local _, isNew = DataService.Load(player)
	StatsService.Inc("joins")
	if isNew then
		StatsService.Inc("newPlayers")
	end
	if not player.Parent then
		DataService.Remove(player) -- parti pendant le chargement
		return
	end
	Monetization.CheckPasses(player)
	SubscriptionService.Check(player, true)
	local plot = BaseService.Assign(player)
	if not plot then
		player:Kick(Locale.Get(player:GetAttribute("Lang"), "kick.full"))
		return
	end
	player.CharacterAdded:Connect(function(character)
		onCharacter(player, character)
	end)
	if player.Character then
		task.spawn(onCharacter, player, player.Character)
	end
	Net.Notify(player, "info", "n.welcome")
end

Players.PlayerAdded:Connect(onPlayerAdded)
for _, player in Players:GetPlayers() do
	task.spawn(onPlayerAdded, player)
end

Players.PlayerRemoving:Connect(function(player)
	StealService.OnLeave(player)
	DataService.Save(player)
	BaseService.Release(player)
	DataService.Remove(player)
end)

game:BindToClose(function()
	DataService.SaveAll()
	StatsService.Flush()
end)
