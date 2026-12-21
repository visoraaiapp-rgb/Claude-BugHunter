--!nonstrict
-- Sauvegarde des joueurs (DataStore) + gestion de l'argent.

local DataStoreService = game:GetService("DataStoreService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local Config = require(ReplicatedStorage.Shared.Config)
local Util = require(ReplicatedStorage.Shared.Util)
local Locale = require(ReplicatedStorage.Shared.Locale)

local DataService = {}

local store
do
	local ok, err = pcall(function()
		store = DataStoreService:GetDataStore(Config.DataStoreName)
	end)
	if not ok then
		warn("[DataService] DataStore indisponible (active « Enable Studio Access to API Services ») :", err)
	end
end

local profiles = {}

local function defaultData()
	return { Cash = Config.StartingCash, Rebirths = 0, Nuggets = {} }
end

local function key(player)
	return "u_" .. player.UserId
end

local function syncAttributes(player, data)
	player:SetAttribute("Cash", data.Cash)
	player:SetAttribute("Rebirths", data.Rebirths)
	local ls = player:FindFirstChild("leaderstats")
	if ls then
		ls.Argent.Value = Util.Money(data.Cash)
		ls.Rebirths.Value = data.Rebirths
	end
end

function DataService.Load(player)
	local data, failed = nil, false
	if store then
		failed = true
		for attempt = 1, 3 do
			local ok, result = pcall(function()
				return store:GetAsync(key(player))
			end)
			if ok then
				data, failed = result, false
				break
			end
			warn("[DataService] Échec du chargement, essai", attempt, result)
			task.wait(attempt)
		end
	end

	local isNew = data == nil and not failed
	data = typeof(data) == "table" and data or defaultData()
	for k, v in defaultData() do
		if data[k] == nil then
			data[k] = v
		end
	end
	-- on retire les nuggets qui n'existent plus dans la config
	for slot, entry in data.Nuggets do
		if typeof(entry) ~= "table" or not Config.NuggetById[entry.Id] then
			data.Nuggets[slot] = nil
		end
	end
	if RunService:IsStudio() and Config.Debug.StudioBonusCash > 0 then
		data.Cash += Config.Debug.StudioBonusCash
	end

	-- si le chargement a échoué, on ne sauvegarde pas (évite d'écraser les vraies données)
	profiles[player] = { Data = data, NoSave = failed }

	local ls = Instance.new("Folder")
	ls.Name = "leaderstats"
	local cash = Instance.new("StringValue")
	cash.Name = "Argent"
	cash.Parent = ls
	local reb = Instance.new("IntValue")
	reb.Name = "Rebirths"
	reb.Parent = ls
	ls.Parent = player

	-- langue : choix sauvegardé, sinon langue Roblox du joueur
	local lang = data.Lang
	if lang ~= "fr" and lang ~= "en" then
		lang = Locale.FromLocaleId(player.LocaleId)
	end
	player:SetAttribute("Lang", lang)

	syncAttributes(player, data)
	return data, isNew
end

-- Relit la sauvegarde (modifiée par l'admin web) et remplace les données en mémoire.
-- Renvoie la nouvelle table, ou nil en cas d'échec.
function DataService.Reload(player)
	local p = profiles[player]
	if not p or not store then
		return nil
	end
	local ok, fresh = pcall(function()
		return store:GetAsync(key(player))
	end)
	if not ok or typeof(fresh) ~= "table" then
		return nil
	end
	p.Data.Cash = tonumber(fresh.Cash) or p.Data.Cash
	p.Data.Rebirths = tonumber(fresh.Rebirths) or p.Data.Rebirths
	local nuggets = {}
	for slot, entry in (typeof(fresh.Nuggets) == "table" and fresh.Nuggets or {}) do
		if typeof(entry) == "table" and Config.NuggetById[entry.Id] then
			nuggets[tostring(slot)] = { Id = entry.Id, Mut = entry.Mut or "None" }
		end
	end
	syncAttributes(player, p.Data)
	return nuggets
end

function DataService.SetLanguage(player, lang)
	local data = DataService.Get(player)
	if not data or (lang ~= "fr" and lang ~= "en") then
		return
	end
	data.Lang = lang
	player:SetAttribute("Lang", lang)
end

function DataService.Get(player)
	local p = profiles[player]
	return p and p.Data
end

function DataService.Sync(player)
	local data = DataService.Get(player)
	if data then
		syncAttributes(player, data)
	end
end

function DataService.AddCash(player, amount)
	local data = DataService.Get(player)
	if not data then
		return
	end
	data.Cash += amount
	syncAttributes(player, data)
end

function DataService.SetCash(player, amount)
	local data = DataService.Get(player)
	if not data then
		return
	end
	data.Cash = amount
	syncAttributes(player, data)
end

function DataService.Spend(player, amount): boolean
	local data = DataService.Get(player)
	if not data or data.Cash < amount then
		return false
	end
	data.Cash -= amount
	syncAttributes(player, data)
	return true
end

function DataService.Save(player)
	local p = profiles[player]
	if not p or p.NoSave or not store then
		return
	end
	local payload = {
		Cash = p.Data.Cash,
		Rebirths = p.Data.Rebirths,
		Nuggets = p.Data.Nuggets,
		Lang = p.Data.Lang,
	}
	for attempt = 1, 3 do
		local ok, err = pcall(function()
			store:UpdateAsync(key(player), function()
				return payload
			end)
		end)
		if ok then
			return
		end
		warn("[DataService] Échec de la sauvegarde, essai", attempt, err)
		task.wait(attempt)
	end
end

function DataService.Remove(player)
	profiles[player] = nil
end

function DataService.SaveAll()
	local pending = 0
	for player in profiles do
		pending += 1
		task.spawn(function()
			DataService.Save(player)
			pending -= 1
		end)
	end
	local start = os.clock()
	while pending > 0 and os.clock() - start < 25 do
		task.wait(0.1)
	end
end

function DataService.StartAutosave(interval)
	task.spawn(function()
		while true do
			task.wait(interval)
			for player in profiles do
				task.spawn(DataService.Save, player)
			end
		end
	end)
end

return DataService
