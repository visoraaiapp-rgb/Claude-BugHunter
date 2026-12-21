--!nonstrict
-- Bases des joueurs : attribution, socles, nuggets posés, verrou, revente.

local PhysicsService = game:GetService("PhysicsService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Workspace = game:GetService("Workspace")

local Config = require(ReplicatedStorage.Shared.Config)
local Util = require(ReplicatedStorage.Shared.Util)
local NuggetFactory = require(ReplicatedStorage.Shared.NuggetFactory)
local Locale = require(ReplicatedStorage.Shared.Locale)
local DataService = require(script.Parent.DataService)
local Net = require(script.Parent.Net)

local BaseService = {}
BaseService.StealHandler = nil -- défini par StealService

local plots = {}
local playerPlot = {}
local liveSlots = {} -- [player] = { [slot] = { Id, Mut, Model } }

local function now()
	return Workspace:GetServerTimeNow()
end

--------------------------------------------------------------------------------
-- Groupes de collision : le propriétaire traverse son propre portail
--------------------------------------------------------------------------------
local function setupCollisionGroups()
	for _, plot in plots do
		local gateGroup, ownerGroup = "Gate" .. plot.Index, "Owner" .. plot.Index
		PhysicsService:RegisterCollisionGroup(gateGroup)
		PhysicsService:RegisterCollisionGroup(ownerGroup)
		PhysicsService:CollisionGroupSetCollidable(gateGroup, ownerGroup, false)
		plot.Gate.CollisionGroup = gateGroup
	end
end

function BaseService.ApplyOwnerCollision(player, character)
	local plot = playerPlot[player]
	if not plot then
		return
	end
	local group = "Owner" .. plot.Index
	local function apply(d)
		if d:IsA("BasePart") then
			d.CollisionGroup = group
		end
	end
	for _, d in character:GetDescendants() do
		apply(d)
	end
	character.DescendantAdded:Connect(apply)
end

--------------------------------------------------------------------------------

function BaseService.Init(plotList)
	plots = plotList
	setupCollisionGroups()
	for _, plot in plots do
		plot.LockPrompt.Triggered:Connect(function(player)
			if plot.Owner == player then
				BaseService.TryLock(player)
			end
		end)
	end
	task.spawn(BaseService._lockLabelLoop)
end

function BaseService.GetPlot(player)
	return playerPlot[player]
end

function BaseService.GetSlotCount(player)
	local data = DataService.Get(player)
	local count = Config.GetSlots(data and data.Rebirths or 0)
	if player:GetAttribute("HasVIP") then
		count += Config.Base.VIPExtraSlots
	end
	if player:GetAttribute("HasClub") then
		count += Config.Subscription.ExtraSlots
	end
	return math.min(count, 24)
end

function BaseService.IsInside(plot, position: Vector3): boolean
	local p = plot.CF:PointToObjectSpace(position)
	return math.abs(p.X) < plot.HalfSize.X and math.abs(p.Z) < plot.HalfSize.Y and p.Y > -3 and p.Y < 25
end

function BaseService.RefreshPlot(player)
	local plot = playerPlot[player]
	if not plot then
		return
	end
	local count = BaseService.GetSlotCount(player)
	for i, ped in plot.Pedestals do
		local active = i <= count
		ped.Base.Transparency = active and 0 or 0.8
		ped.Ring.Transparency = active and 0 or 1
	end
	local data = DataService.Get(player)
	Locale.Tag(plot.OwnerLabel, "plot.owner", { player.DisplayName })
	Locale.Tag(plot.SubLabel, "plot.sub", { data and data.Rebirths or 0, count })
	player:SetAttribute("SlotCount", count)
end

function BaseService.Assign(player)
	for _, plot in plots do
		if not plot.Owner then
			plot.Owner = player
			plot.LockedUntil = 0
			plot.LockCooldownUntil = 0
			playerPlot[player] = plot
			liveSlots[player] = {}
			plot.LockPrompt:SetAttribute("OwnerUserId", player.UserId)
			player:SetAttribute("PlotIndex", plot.Index)
			BaseService.RefreshPlot(player)

			local data = DataService.Get(player)
			local count = BaseService.GetSlotCount(player)
			for slotKey, entry in data.Nuggets do
				local slot = tonumber(slotKey)
				if slot and slot <= count then
					BaseService.PlaceNugget(player, slot, entry)
				else
					data.Nuggets[slotKey] = nil
				end
			end
			return plot
		end
	end
	return nil
end

function BaseService.Release(player)
	local plot = playerPlot[player]
	if not plot then
		return
	end
	for _, entry in liveSlots[player] or {} do
		if entry.Model then
			entry.Model:Destroy()
		end
	end
	plot.Owner = nil
	plot.LockedUntil = 0
	plot.LockCooldownUntil = 0
	plot.Gate.Transparency = 1
	plot.Gate.CanCollide = false
	plot.LockPrompt:SetAttribute("OwnerUserId", nil)
	Locale.Tag(plot.OwnerLabel, "plot.free")
	Locale.Tag(plot.SubLabel, "")
	for _, ped in plot.Pedestals do
		ped.Base.Transparency = 0
		ped.Ring.Transparency = 0
	end
	playerPlot[player] = nil
	liveSlots[player] = nil
end

function BaseService.FirstFreeSlot(player)
	local slots = liveSlots[player]
	if not slots then
		return nil
	end
	for i = 1, BaseService.GetSlotCount(player) do
		if not slots[i] then
			return i
		end
	end
	return nil
end

function BaseService.GetEntry(player, slot)
	local slots = liveSlots[player]
	return slots and slots[slot]
end

function BaseService.GetEntries(player)
	return liveSlots[player] or {}
end

function BaseService.CountAtLeast(player, rarityId)
	local minOrder = Config.RarityOrder(rarityId)
	local n = 0
	for _, entry in BaseService.GetEntries(player) do
		if Config.RarityOrder(Config.NuggetById[entry.Id].Rarity) >= minOrder then
			n += 1
		end
	end
	return n
end

function BaseService.GetIncome(player)
	local total = 0
	for _, entry in BaseService.GetEntries(player) do
		total += Config.GetIncome(entry.Id, entry.Mut)
	end
	return total
end

function BaseService.PlaceNugget(player, slot, entry, protectSeconds)
	local plot = playerPlot[player]
	local slots = liveSlots[player]
	if not plot or not slots or slots[slot] then
		return false
	end
	local def = Config.NuggetById[entry.Id]
	local mut = entry.Mut or "None"

	local model = NuggetFactory.Build(entry.Id, mut)
	model.Name = "Owned_" .. entry.Id
	model:SetAttribute("OwnerUserId", player.UserId)
	model:SetAttribute("Slot", slot)
	if protectSeconds then
		model:SetAttribute("ProtectedUntil", now() + protectSeconds)
	end
	local root = model.PrimaryPart
	root.CFrame = plot.Slots[slot] * CFrame.new(0, model:GetAttribute("HalfHeight"), 0)
	NuggetFactory.AttachBillboard(model)

	local steal = Instance.new("ProximityPrompt")
	steal.Name = "StealPrompt"
	Locale.TagPrompt(steal, "prompt.steal", nil, "n:" .. def.Id)
	steal.HoldDuration = Config.Base.StealHold
	steal.MaxActivationDistance = 8
	steal.RequiresLineOfSight = false
	steal:SetAttribute("OwnerUserId", player.UserId)
	steal.Parent = root
	steal.Triggered:Connect(function(thief)
		if BaseService.StealHandler then
			BaseService.StealHandler(thief, player, slot)
		end
	end)

	local sell = Instance.new("ProximityPrompt")
	sell.Name = "SellPrompt"
	Locale.TagPrompt(sell, "prompt.sell", { Util.Money(Config.GetPrice(entry.Id, mut) * Config.Base.SellRatio) }, "n:" .. def.Id)
	sell.HoldDuration = 1
	sell.MaxActivationDistance = 8
	sell.RequiresLineOfSight = false
	sell.KeyboardKeyCode = Enum.KeyCode.F
	sell:SetAttribute("OwnerUserId", player.UserId)
	sell.Parent = root
	sell.Triggered:Connect(function(who)
		if who == player then
			BaseService.Sell(player, slot)
		end
	end)

	model.Parent = plot.NuggetFolder
	slots[slot] = { Id = entry.Id, Mut = mut, Model = model }
	DataService.Get(player).Nuggets[tostring(slot)] = { Id = entry.Id, Mut = mut }
	return true
end

function BaseService.RemoveNugget(player, slot)
	local slots = liveSlots[player]
	local entry = slots and slots[slot]
	if not entry then
		return nil
	end
	if entry.Model then
		entry.Model:Destroy()
	end
	slots[slot] = nil
	local data = DataService.Get(player)
	if data then
		data.Nuggets[tostring(slot)] = nil
	end
	return { Id = entry.Id, Mut = entry.Mut }
end

function BaseService.ClearAll(player)
	for slot in BaseService.GetEntries(player) do
		BaseService.RemoveNugget(player, slot)
	end
end

function BaseService.Sell(player, slot)
	local entry = BaseService.RemoveNugget(player, slot)
	if not entry then
		return
	end
	local value = Config.GetPrice(entry.Id, entry.Mut) * Config.Base.SellRatio
	DataService.AddCash(player, value)
	Net.Notify(player, "success", "n.sold", "@nf:" .. entry.Id .. "|" .. entry.Mut, Util.Money(value))
end

--------------------------------------------------------------------------------
-- Verrou
--------------------------------------------------------------------------------
local function setGate(plot, locked)
	plot.Gate.Transparency = locked and 0.15 or 1
	plot.Gate.CanCollide = locked
end

function BaseService.IsLocked(player)
	local plot = playerPlot[player]
	return plot ~= nil and plot.LockedUntil > now()
end

function BaseService.TryLock(player)
	local plot = playerPlot[player]
	if not plot then
		return
	end
	local t = now()
	if plot.LockedUntil > t then
		Net.Notify(player, "info", "n.alreadyLocked")
		return
	end
	if plot.LockCooldownUntil > t then
		Net.Notify(player, "error", "n.lockCooldown", Util.Time(plot.LockCooldownUntil - t))
		return
	end
	local duration = player:GetAttribute("HasLockPlus") and Config.Base.LockDurationPlus or Config.Base.LockDuration
	plot.LockedUntil = t + duration
	plot.LockCooldownUntil = plot.LockedUntil + Config.Base.LockCooldown
	player:SetAttribute("LockedUntil", plot.LockedUntil)
	setGate(plot, true)
	Net.Notify(player, "success", "n.lockOn", duration)
	task.delay(duration, function()
		if plot.Owner == player and plot.LockedUntil <= now() + 0.1 then
			setGate(plot, false)
			Net.Notify(player, "warning", "n.lockOff")
		end
	end)
end

function BaseService._lockLabelLoop()
	while true do
		local t = now()
		for _, plot in plots do
			local key, arg = "lock.ready", nil
			if plot.Owner and plot.LockedUntil > t then
				key, arg = "lock.locked", Util.Time(plot.LockedUntil - t)
			elseif plot.Owner and plot.LockCooldownUntil > t then
				key, arg = "lock.cooldown", Util.Time(plot.LockCooldownUntil - t)
			end
			local encoded = Locale.EncodeArgs(arg and { arg } or nil)
			if plot.LockLabel:GetAttribute("LocKey") ~= key or plot.LockLabel:GetAttribute("LocArgs") ~= encoded then
				Locale.Tag(plot.LockLabel, key, arg and { arg } or nil)
			end
		end
		task.wait(0.5)
	end
end

return BaseService
