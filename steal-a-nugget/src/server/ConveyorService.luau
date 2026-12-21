--!nonstrict
-- Tapis roulant : fait apparaître des nuggets aléatoires que les joueurs achètent.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local TweenService = game:GetService("TweenService")

local Config = require(ReplicatedStorage.Shared.Config)
local Util = require(ReplicatedStorage.Shared.Util)
local NuggetFactory = require(ReplicatedStorage.Shared.NuggetFactory)
local Locale = require(ReplicatedStorage.Shared.Locale)
local DataService = require(script.Parent.DataService)
local BaseService = require(script.Parent.BaseService)
local GameState = require(script.Parent.GameState)
local StatsService = require(script.Parent.StatsService)
local Net = require(script.Parent.Net)

local ConveyorService = {}

local rng = Random.new()
local info
local itemsFolder
local spawnCount = 0

function ConveyorService.RollRarity()
	local total, weights = 0, {}
	for i, r in Config.Rarities do
		local w = r.Weight
		if r.Order > 1 then
			w *= GameState.Luck
		end
		weights[i] = w
		total += w
	end
	local x = rng:NextNumber() * total
	for i, r in Config.Rarities do
		x -= weights[i]
		if x <= 0 then
			return r.Id
		end
	end
	return Config.Rarities[1].Id
end

function ConveyorService.RollMutation()
	local force = GameState.ForceMutation
	if force and rng:NextNumber() < force.Chance then
		return force.Id
	end
	local total, pool = 0, {}
	for _, m in Config.Mutations do
		if not m.Seasonal or Config.Seasonal[m.Seasonal] then
			local w = m.Weight
			if m.Id ~= "None" then
				w *= GameState.MutationMult
			end
			table.insert(pool, { Id = m.Id, W = w })
			total += w
		end
	end
	local x = rng:NextNumber() * total
	for _, p in pool do
		x -= p.W
		if x <= 0 then
			return p.Id
		end
	end
	return "None"
end

local function onBuy(player, model, def, mut)
	if model:GetAttribute("Sold") then
		return
	end
	local price = Config.GetPrice(def.Id, mut)
	local slot = BaseService.FirstFreeSlot(player)
	if not slot then
		Net.Notify(player, "error", "n.baseFull")
		return
	end
	if not DataService.Spend(player, price) then
		Net.Notify(player, "error", "n.noCash", Util.Money(price))
		return
	end
	model:SetAttribute("Sold", true)
	model:Destroy()
	BaseService.PlaceNugget(player, slot, { Id = def.Id, Mut = mut })

	local rarity = Config.RarityById[def.Rarity]
	local nameRef = "@nf:" .. def.Id .. "|" .. mut
	Net.Notify(player, rarity.Order >= 5 and "epic" or "success", "n.bought", nameRef)
	StatsService.Inc("purchases")
	if rarity.Order >= 6 then
		Net.NotifyAll("epic", "n.boughtAll", player.DisplayName, nameRef, "@r:" .. rarity.Id)
	end
end

function ConveyorService.Spawn(forcedRarity)
	local rarityId = forcedRarity or ConveyorService.RollRarity()
	local pool = Config.NuggetsByRarity[rarityId]
	local def = pool[rng:NextInteger(1, #pool)]
	local mut = ConveyorService.RollMutation()

	local model = NuggetFactory.Build(def.Id, mut)
	model.Name = "Belt_" .. def.Id
	local hh = model:GetAttribute("HalfHeight")
	spawnCount += 1
	-- alterne l'orientation pour que les deux côtés voient des visages
	local face = (spawnCount % 2 == 0) and 0 or math.pi
	local rot = CFrame.Angles(0, face, 0)
	local root = model.PrimaryPart
	root.CFrame = info.StartCF * CFrame.new(0, hh, 0) * rot
	NuggetFactory.AttachBillboard(model, { ShowPrice = true })

	local prompt = Instance.new("ProximityPrompt")
	prompt.Name = "BuyPrompt"
	Locale.TagPrompt(prompt, "prompt.buy", { Util.Money(Config.GetPrice(def.Id, mut)) }, "n:" .. def.Id)
	prompt.HoldDuration = 0.25
	prompt.MaxActivationDistance = 11
	prompt.RequiresLineOfSight = false
	prompt.Parent = root
	prompt.Triggered:Connect(function(player)
		onBuy(player, model, def, mut)
	end)

	model.Parent = itemsFolder

	local tween = TweenService:Create(
		root,
		TweenInfo.new(Config.Conveyor.TravelTime, Enum.EasingStyle.Linear),
		{ CFrame = info.EndCF * CFrame.new(0, hh, 0) * rot }
	)
	tween.Completed:Connect(function()
		if model.Parent then
			model:Destroy()
		end
	end)
	tween:Play()

	local rarity = Config.RarityById[rarityId]
	if rarity.Order >= Config.Conveyor.AnnounceFromOrder then
		Net.NotifyAll("epic", "n.incoming", "@nf:" .. def.Id .. "|" .. mut, "@r:" .. rarity.Id)
	end
	return model
end

function ConveyorService.Init(conveyorInfo)
	info = conveyorInfo
	itemsFolder = Instance.new("Folder")
	itemsFolder.Name = "BeltItems"
	itemsFolder.Parent = info.Folder
	task.spawn(function()
		while true do
			ConveyorService.Spawn()
			task.wait(Config.Conveyor.SpawnInterval)
		end
	end)
end

return ConveyorService
