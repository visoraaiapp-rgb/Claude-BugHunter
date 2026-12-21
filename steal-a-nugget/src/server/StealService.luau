--!nonstrict
-- Vol : porter un nugget au-dessus de la tête, le ramener dans sa base,
-- ou le faire lâcher d'un coup de batte.

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local Workspace = game:GetService("Workspace")

local Config = require(ReplicatedStorage.Shared.Config)
local NuggetFactory = require(ReplicatedStorage.Shared.NuggetFactory)
local BaseService = require(script.Parent.BaseService)
local Net = require(script.Parent.Net)
local StatsService = require(script.Parent.StatsService)

local StealService = {}

local carrying = {} -- [thief] = { Id, Mut, FromUserId, Model }
local lastSwing = {}

local function now()
	return Workspace:GetServerTimeNow()
end

-- référence traduite côté client
local function nuggetName(id, mut)
	return "@nf:" .. id .. "|" .. (mut or "None")
end

local function humanoidOf(player)
	local char = player.Character
	local hum = char and char:FindFirstChildOfClass("Humanoid")
	if hum and hum.Health > 0 then
		return hum, char
	end
	return nil
end

function StealService.IsCarrying(player)
	return carrying[player] ~= nil
end

local function stopCarry(thief)
	local c = carrying[thief]
	if not c then
		return nil
	end
	carrying[thief] = nil
	if c.Model then
		c.Model:Destroy()
	end
	local hum = humanoidOf(thief)
	if hum then
		hum.WalkSpeed = Config.Base.WalkSpeed
	end
	thief:SetAttribute("Carrying", nil)
	return c
end

-- Le nugget retourne chez son propriétaire (s'il est encore là et a de la place)
local function returnToOwner(c)
	local owner = Players:GetPlayerByUserId(c.FromUserId)
	if owner and BaseService.GetPlot(owner) then
		local slot = BaseService.FirstFreeSlot(owner)
		if slot then
			BaseService.PlaceNugget(owner, slot, { Id = c.Id, Mut = c.Mut }, Config.Base.StealProtect)
			Net.Notify(owner, "success", "n.returned", nuggetName(c.Id, c.Mut))
			return true
		end
	end
	return false
end

function StealService.Drop(thief, reason)
	local c = stopCarry(thief)
	if not c then
		return
	end
	returnToOwner(c)
	if reason == "hit" then
		Net.Notify(thief, "error", "n.hitDrop")
	elseif reason == "died" then
		Net.Notify(thief, "error", "n.lostCarry")
	end
end

function StealService.TrySteal(thief, owner, slot)
	if thief == owner or carrying[thief] then
		if carrying[thief] then
			Net.Notify(thief, "error", "n.alreadyCarrying")
		end
		return
	end
	local hum, char = humanoidOf(thief)
	local hrp = char and char:FindFirstChild("HumanoidRootPart")
	if not hum or not hrp then
		return
	end
	if not BaseService.GetPlot(thief) then
		return
	end
	if BaseService.IsLocked(owner) then
		Net.Notify(thief, "error", "n.targetLocked")
		return
	end
	local entry = BaseService.GetEntry(owner, slot)
	if not entry or not entry.Model then
		return
	end
	if (entry.Model:GetAttribute("ProtectedUntil") or 0) > now() then
		Net.Notify(thief, "error", "n.protected")
		return
	end
	if (entry.Model.PrimaryPart.Position - hrp.Position).Magnitude > 14 then
		return
	end

	local removed = BaseService.RemoveNugget(owner, slot)
	if not removed then
		return
	end

	local model = NuggetFactory.Build(removed.Id, removed.Mut)
	model.Name = "Carried"
	local root = model.PrimaryPart
	root.Anchored = false
	root.Massless = true
	root.CFrame = hrp.CFrame * CFrame.new(0, 3.2 + model:GetAttribute("HalfHeight"), 0)
	local weld = Instance.new("WeldConstraint")
	weld.Part0 = hrp
	weld.Part1 = root
	weld.Parent = root
	model.Parent = char

	hum.WalkSpeed = Config.Base.WalkSpeed * Config.Base.CarrySpeedMult
	thief:SetAttribute("Carrying", removed.Id .. "|" .. removed.Mut)
	carrying[thief] = { Id = removed.Id, Mut = removed.Mut, FromUserId = owner.UserId, Model = model }

	Net.Notify(thief, "warning", "n.carryGo", nuggetName(removed.Id, removed.Mut))
	Net.Notify(owner, "error", "n.beingStolen", thief.DisplayName, nuggetName(removed.Id, removed.Mut))
end

local function deliver(thief, slot)
	local c = stopCarry(thief)
	if not c then
		return
	end
	BaseService.PlaceNugget(thief, slot, { Id = c.Id, Mut = c.Mut }, Config.Base.StealProtect)
	Net.Notify(thief, "success", "n.stealOk", nuggetName(c.Id, c.Mut))
	StatsService.Inc("steals")
	local owner = Players:GetPlayerByUserId(c.FromUserId)
	if owner then
		Net.Notify(owner, "error", "n.stolenFrom", thief.DisplayName, nuggetName(c.Id, c.Mut))
	end
end

--------------------------------------------------------------------------------
-- Batte
--------------------------------------------------------------------------------
local function makeBat()
	local tool = Instance.new("Tool")
	tool.Name = "Bat"
	tool.ToolTip = "Hit a thief to get the nugget back"
	tool:SetAttribute("LocName", "tool.bat")
	tool:SetAttribute("LocTip", "tool.batTip")
	tool.CanBeDropped = false
	tool.RequiresHandle = true
	tool.GripPos = Vector3.new(0, -1.3, 0)

	local handle = Instance.new("Part")
	handle.Name = "Handle"
	handle.Size = Vector3.new(0.35, 3.6, 0.35)
	handle.Color = Color3.fromRGB(165, 115, 70)
	handle.Material = Enum.Material.Wood
	handle.CanCollide = false
	handle.Massless = true
	handle.Parent = tool

	local head = Instance.new("Part")
	head.Name = "Head"
	head.Size = Vector3.new(0.6, 1.8, 0.6)
	head.Color = Color3.fromRGB(150, 100, 60)
	head.Material = Enum.Material.Wood
	head.CanCollide = false
	head.Massless = true
	head.CFrame = handle.CFrame * CFrame.new(0, 1.6, 0)
	local w = Instance.new("WeldConstraint")
	w.Part0 = handle
	w.Part1 = head
	w.Parent = head
	head.Parent = tool

	local tape = Instance.new("Part")
	tape.Name = "Grip"
	tape.Size = Vector3.new(0.4, 0.9, 0.4)
	tape.Color = Color3.fromRGB(30, 30, 35)
	tape.Material = Enum.Material.Fabric
	tape.CanCollide = false
	tape.Massless = true
	tape.CFrame = handle.CFrame * CFrame.new(0, -1.3, 0)
	local w2 = Instance.new("WeldConstraint")
	w2.Part0 = handle
	w2.Part1 = tape
	w2.Parent = tape
	tape.Parent = tool
	return tool
end

local function onSwing(player, tool)
	local t = os.clock()
	if lastSwing[player] and t - lastSwing[player] < Config.Base.BatCooldown then
		return
	end
	lastSwing[player] = t

	-- petite animation de frappe (rotation de la prise)
	local base = tool.Grip
	tool.Grip = base * CFrame.Angles(math.rad(-80), 0, 0)
	task.delay(0.18, function()
		if tool.Parent then
			tool.Grip = base
		end
	end)

	local _, char = humanoidOf(player)
	local hrp = char and char:FindFirstChild("HumanoidRootPart")
	if not hrp then
		return
	end
	Net.SfxAt("whoosh", hrp.Position)
	for victim in carrying do
		if victim ~= player then
			local vChar = victim.Character
			local vHrp = vChar and vChar:FindFirstChild("HumanoidRootPart")
			if vHrp and (vHrp.Position - hrp.Position).Magnitude <= Config.Base.BatRange then
				local dir = (vHrp.Position - hrp.Position) * Vector3.new(1, 0, 1)
				dir = dir.Magnitude > 0 and dir.Unit or hrp.CFrame.LookVector
				vHrp.AssemblyLinearVelocity = dir * 55 + Vector3.new(0, 30, 0)
				Net.SfxAt("bonk", vHrp.Position)
				StealService.Drop(victim, "hit")
				Net.Notify(player, "success", "n.hitOk")
			end
		end
	end
end

function StealService.OnCharacter(player, character)
	local hum = character:WaitForChild("Humanoid", 10)
	if not hum then
		return
	end
	hum.WalkSpeed = Config.Base.WalkSpeed
	hum.Died:Connect(function()
		StealService.Drop(player, "died")
	end)
	local backpack = player:WaitForChild("Backpack", 10)
	if backpack then
		local bat = makeBat()
		bat.Activated:Connect(function()
			onSwing(player, bat)
		end)
		bat.Parent = backpack
	end
end

function StealService.OnLeave(player)
	StealService.Drop(player, "left")
	lastSwing[player] = nil
end

function StealService.Init()
	BaseService.StealHandler = StealService.TrySteal

	-- livraison : le voleur entre dans sa propre base
	local acc = 0
	RunService.Heartbeat:Connect(function(dt)
		acc += dt
		if acc < 0.2 then
			return
		end
		acc = 0
		for thief, c in carrying do
			local char = thief.Character
			local hrp = char and char:FindFirstChild("HumanoidRootPart")
			local plot = BaseService.GetPlot(thief)
			if hrp and plot and BaseService.IsInside(plot, hrp.Position) then
				local slot = BaseService.FirstFreeSlot(thief)
				if slot then
					deliver(thief, slot)
				elseif not c.WarnedFull then
					c.WarnedFull = true
					Net.Notify(thief, "error", "n.baseFullCarry")
				end
			end
		end
	end)
end

return StealService
