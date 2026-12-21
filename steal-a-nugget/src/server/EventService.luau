--!nonstrict
-- Événements serveur : Pluie de Frites, Friteuse en Folie, Nugget Royal, Minuit Doré.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Workspace = game:GetService("Workspace")

local Config = require(ReplicatedStorage.Shared.Config)
local GameState = require(script.Parent.GameState)
local ConveyorService = require(script.Parent.ConveyorService)
local Net = require(script.Parent.Net)

local EventService = {}

local rng = Random.new()

local function reset()
	GameState.Luck = 1
	GameState.MutationMult = 1
	GameState.ForceMutation = nil
	GameState.ActiveToken = nil
	ReplicatedStorage:SetAttribute("EventId", nil)
	ReplicatedStorage:SetAttribute("EventGifter", nil)
	ReplicatedStorage:SetAttribute("EventEndsAt", nil)
	ReplicatedStorage:SetAttribute("EventColor", nil)
end

function EventService.Start(eventId, gifterName)
	local ev = Config.EventById[eventId]
	if not ev then
		warn("Événement inconnu :", eventId)
		return
	end
	local token = {}
	GameState.ActiveToken = token
	GameState.Luck = ev.Luck or 1
	GameState.MutationMult = ev.MutationMult or 1
	GameState.ForceMutation = ev.ForceMutation

	-- le client affiche le nom et la description dans sa langue
	ReplicatedStorage:SetAttribute("EventId", ev.Id)
	ReplicatedStorage:SetAttribute("EventGifter", gifterName)
	ReplicatedStorage:SetAttribute("EventEndsAt", Workspace:GetServerTimeNow() + ev.Duration)
	ReplicatedStorage:SetAttribute("EventColor", ev.Color)
	Net.BannerEvent:FireAllClients(ev.Id, gifterName)

	if ev.SpawnRarity then
		ConveyorService.Spawn(ev.SpawnRarity)
	end

	task.delay(ev.Duration, function()
		if GameState.ActiveToken == token then
			reset()
		end
	end)
end

function EventService.Init()
	reset()

	local randomEvents = {}
	for _, ev in Config.Events do
		if ev.Random then
			table.insert(randomEvents, ev.Id)
		end
	end

	task.spawn(function()
		while true do
			task.wait(rng:NextInteger(Config.EventInterval.Min, Config.EventInterval.Max))
			if not GameState.ActiveToken and #randomEvents > 0 then
				EventService.Start(randomEvents[rng:NextInteger(1, #randomEvents)])
			end
		end
	end)

	if Config.HourlyEvent then
		task.spawn(function()
			while true do
				task.wait(3600)
				EventService.Start(Config.HourlyEvent)
			end
		end)
	end
end

return EventService
