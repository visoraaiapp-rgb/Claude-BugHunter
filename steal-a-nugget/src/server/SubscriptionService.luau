--!nonstrict
-- Abonnement Roblox « Nugget Club » : revenus ×1,5, +2 emplacements, badge CLUB.
-- Vendu et prélevé par Roblox (MarketplaceService), donc conforme aux règles de la plateforme.

local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Config = require(ReplicatedStorage.Shared.Config)
local BaseService = require(script.Parent.BaseService)
local StatsService = require(script.Parent.StatsService)
local Net = require(script.Parent.Net)

local SubscriptionService = {}

local function subId()
	return Config.Subscription and Config.Subscription.Id or ""
end

-- initial = true au chargement du joueur (pas encore de base : pas de rafraîchissement ni de message)
function SubscriptionService.Check(player, initial)
	local id = subId()
	if id == "" then
		return
	end
	local ok, status = pcall(MarketplaceService.GetUserSubscriptionStatusAsync, MarketplaceService, player, id)
	if not ok then
		warn("[Club] Statut d'abonnement indisponible :", status)
		return
	end
	local active = status.IsSubscribed == true
	local was = player:GetAttribute("HasClub") == true
	player:SetAttribute("HasClub", active)
	StatsService.RecordClub(player.UserId, active, status.IsRenewing == true)
	if initial or active == was then
		return
	end
	BaseService.RefreshPlot(player)
	if active then
		StatsService.Inc("clubJoins")
		Net.Notify(player, "epic", "n.clubOn")
	end
end

function SubscriptionService.Init()
	if subId() == "" then
		return
	end
	-- achat, renouvellement ou résiliation pendant la partie
	Players.UserSubscriptionStatusChanged:Connect(function(player, changedId)
		if changedId == subId() then
			SubscriptionService.Check(player, false)
		end
	end)
end

return SubscriptionService
