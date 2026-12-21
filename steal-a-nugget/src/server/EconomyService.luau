--!nonstrict
-- Revenus passifs (chaque seconde) et Rebirths.

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Workspace = game:GetService("Workspace")

local Config = require(ReplicatedStorage.Shared.Config)
local Util = require(ReplicatedStorage.Shared.Util)
local DataService = require(script.Parent.DataService)
local BaseService = require(script.Parent.BaseService)
local StealService = require(script.Parent.StealService)
local Net = require(script.Parent.Net)
local StatsService = require(script.Parent.StatsService)

local EconomyService = {}

function EconomyService.GetMultiplier(player)
	local data = DataService.Get(player)
	local mult = 1 + Config.GetRebirthBonus(data and data.Rebirths or 0)
	if player:GetAttribute("HasDoubleCash") then
		mult *= 2
	end
	if (player:GetAttribute("BoostUntil") or 0) > Workspace:GetServerTimeNow() then
		mult *= 2
	end
	if player:GetAttribute("HasClub") then
		mult *= Config.Subscription.IncomeMult
	end
	-- multiplicateur global lancé depuis l'admin web (ex. week-end ×2)
	local globalMult = ReplicatedStorage:GetAttribute("GlobalMult")
	if globalMult and (ReplicatedStorage:GetAttribute("GlobalMultUntil") or 0) > os.time() then
		mult *= globalMult
	end
	return mult
end

function EconomyService.GetIncomePerSecond(player)
	return BaseService.GetIncome(player) * EconomyService.GetMultiplier(player)
end

function EconomyService.TryRebirth(player)
	local data = DataService.Get(player)
	if not data then
		return false, "r.notLoaded"
	end
	local level = data.Rebirths + 1
	local req = Config.GetRebirth(level)
	local rarity = Config.RarityById[req.Rarity]

	if StealService.IsCarrying(player) then
		return false, "r.carrying"
	end
	if data.Cash < req.Cost then
		return false, "r.cost", { Util.Money(req.Cost) }
	end
	if BaseService.CountAtLeast(player, req.Rarity) < req.Count then
		return false, "r.req", { req.Count, "@r:" .. rarity.Id }
	end

	BaseService.ClearAll(player)
	data.Rebirths = level
	DataService.SetCash(player, Config.StartingCash)
	BaseService.RefreshPlot(player)
	StatsService.Inc("rebirths")
	Net.NotifyAll("epic", "n.rebirthAll", player.DisplayName, level)
	return true, "r.ok", { level, math.floor(req.TotalBonus * 100 + 0.5) }
end

function EconomyService.Init()
	Net.RebirthFunction.OnServerInvoke = function(player)
		return EconomyService.TryRebirth(player)
	end

	task.spawn(function()
		while true do
			task.wait(1)
			for _, player in Players:GetPlayers() do
				if DataService.Get(player) then
					local income = EconomyService.GetIncomePerSecond(player)
					if income > 0 then
						DataService.AddCash(player, income)
					end
					if player:GetAttribute("IncomePerSec") ~= income then
						player:SetAttribute("IncomePerSec", income)
					end
					player:SetAttribute("Multiplier", EconomyService.GetMultiplier(player))
				end
			end
		end
	end)
end

return EconomyService
