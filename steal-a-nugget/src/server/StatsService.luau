--!nonstrict
-- Statistiques pour l'application web d'administration.
-- Compteurs du jour regroupés en mémoire puis écrits toutes les 60 s dans le DataStore admin :
--   clé "day-AAAA-MM-JJ" -> { joins, newPlayers, purchases, steals, rebirths, robux, clubJoins }
--   clé "club"           -> { members = { [userId] = { since, renewing, seen } } }

local DataStoreService = game:GetService("DataStoreService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Config = require(ReplicatedStorage.Shared.Config)

local StatsService = {}

local store
pcall(function()
	store = DataStoreService:GetDataStore(Config.AdminDataStore)
end)

local counters = {}
local club = {}

function StatsService.Inc(name, amount)
	counters[name] = (counters[name] or 0) + (amount or 1)
end

function StatsService.RecordClub(userId, active, renewing)
	club[tostring(userId)] = { Active = active, Renewing = renewing }
end

function StatsService.Flush()
	if not store then
		return
	end
	if next(counters) then
		local batch = counters
		counters = {}
		local ok, err = pcall(function()
			store:UpdateAsync("day-" .. os.date("!%Y-%m-%d"), function(old)
				old = typeof(old) == "table" and old or {}
				for k, v in batch do
					old[k] = (old[k] or 0) + v
				end
				return old
			end)
		end)
		if not ok then
			warn("[Stats] Échec d'écriture :", err)
			for k, v in batch do -- on réessaiera au prochain tour
				counters[k] = (counters[k] or 0) + v
			end
		end
	end
	if next(club) then
		local batch = club
		club = {}
		local now = os.time()
		pcall(function()
			store:UpdateAsync("club", function(old)
				old = typeof(old) == "table" and old or {}
				old.members = typeof(old.members) == "table" and old.members or {}
				for uid, s in batch do
					if s.Active then
						local prev = old.members[uid]
						old.members[uid] = { since = prev and prev.since or now, renewing = s.Renewing, seen = now }
					else
						old.members[uid] = nil
					end
				end
				return old
			end)
		end)
	end
end

function StatsService.Init()
	task.spawn(function()
		while true do
			task.wait(60)
			StatsService.Flush()
		end
	end)
end

return StatsService
