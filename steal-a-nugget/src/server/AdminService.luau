--!nonstrict
-- Commandes envoyées en direct par l'application web d'administration (MessagingService, sujet Config.AdminTopic).
-- Format : JSON { cmd = "...", ... }
--   event    { id }                 lance un événement sur tous les serveurs
--   announce { fr, en }             message à tous les joueurs (dans leur langue)
--   mult     { value, untilTs }     multiplicateur de revenus global jusqu'à une date (secondes Unix)
--   reload   { userId }             recharge la sauvegarde d'un joueur modifiée depuis le site
--   kick     { userId, reason }     expulse un joueur
--   shutdown { fr, en }             expulse tout le monde (mise à jour)

local DataStoreService = game:GetService("DataStoreService")
local HttpService = game:GetService("HttpService")
local MessagingService = game:GetService("MessagingService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Config = require(ReplicatedStorage.Shared.Config)
local DataService = require(script.Parent.DataService)
local BaseService = require(script.Parent.BaseService)
local EventService = require(script.Parent.EventService)
local StealService = require(script.Parent.StealService)
local Net = require(script.Parent.Net)

local AdminService = {}

local function text(player, msg)
	local fr, en = tostring(msg.fr or ""), tostring(msg.en or "")
	if player:GetAttribute("Lang") == "fr" then
		return fr ~= "" and fr or en
	end
	return en ~= "" and en or fr
end

local function setMult(value, untilTs)
	value = tonumber(value)
	untilTs = tonumber(untilTs)
	if not value or not untilTs or untilTs <= os.time() then
		ReplicatedStorage:SetAttribute("GlobalMult", nil)
		ReplicatedStorage:SetAttribute("GlobalMultUntil", nil)
		return false
	end
	ReplicatedStorage:SetAttribute("GlobalMult", math.clamp(value, 1, 10))
	ReplicatedStorage:SetAttribute("GlobalMultUntil", untilTs)
	return true
end

local commands = {}

function commands.event(msg)
	if Config.EventById[msg.id] then
		EventService.Start(msg.id)
	end
end

function commands.announce(msg)
	for _, player in Players:GetPlayers() do
		Net.Notify(player, "epic", "n.admin", text(player, msg))
	end
end

function commands.mult(msg)
	if setMult(msg.value, msg.untilTs) then
		Net.NotifyAll("epic", "n.globalMult", ReplicatedStorage:GetAttribute("GlobalMult"))
	end
end

function commands.reload(msg)
	local player = Players:GetPlayerByUserId(tonumber(msg.userId) or 0)
	if not player then
		return
	end
	local nuggets = DataService.Reload(player)
	if not nuggets then
		return
	end
	StealService.OnLeave(player) -- lâche un éventuel nugget porté
	BaseService.ClearAll(player)
	BaseService.RefreshPlot(player)
	local count = BaseService.GetSlotCount(player)
	for slotKey, entry in nuggets do
		local slot = tonumber(slotKey)
		if slot and slot <= count then
			BaseService.PlaceNugget(player, slot, entry)
		end
	end
	Net.Notify(player, "info", "n.adminUpdate")
end

function commands.kick(msg)
	local player = Players:GetPlayerByUserId(tonumber(msg.userId) or 0)
	if player then
		player:Kick(tostring(msg.reason or ""))
	end
end

function commands.shutdown(msg)
	for _, player in Players:GetPlayers() do
		player:Kick(text(player, msg))
	end
end

function AdminService.Init()
	-- multiplicateur global encore actif (pour les serveurs qui démarrent après son lancement)
	task.spawn(function()
		local ok, live = pcall(function()
			return DataStoreService:GetDataStore(Config.AdminDataStore):GetAsync("live")
		end)
		if ok and typeof(live) == "table" then
			setMult(live.mult, live.untilTs)
		end
	end)

	local ok, err = pcall(function()
		MessagingService:SubscribeAsync(Config.AdminTopic, function(packet)
			local okDecode, msg = pcall(HttpService.JSONDecode, HttpService, packet.Data)
			if okDecode and typeof(msg) == "table" and commands[msg.cmd] then
				local okRun, runErr = pcall(commands[msg.cmd], msg)
				if not okRun then
					warn("[Admin] Commande", msg.cmd, "en erreur :", runErr)
				end
			end
		end)
	end)
	if not ok then
		warn("[Admin] MessagingService indisponible :", err)
	end
end

return AdminService
