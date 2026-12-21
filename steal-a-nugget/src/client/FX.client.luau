--!nonstrict
-- Effets visuels côté client : arc-en-ciel, glitch, dégradés animés,
-- tapis roulant animé, et affichage des bons ProximityPrompts.

local CollectionService = game:GetService("CollectionService")
local Players = game:GetService("Players")
local RunService = game:GetService("RunService")
local Workspace = game:GetService("Workspace")

local player = Players.LocalPlayer

--------------------------------------------------------------------------------
-- Suivi des objets taggés
--------------------------------------------------------------------------------
local function skinParts(model)
	local list = {}
	for _, d in model:GetDescendants() do
		if d:IsA("BasePart") and d.Name == "Skin" then
			table.insert(list, d)
		end
	end
	return list
end

local function track(tag, collect)
	local set = {}
	local function add(inst)
		set[inst] = collect and collect(inst) or true
		if collect then
			task.delay(0.5, function() -- les enfants peuvent arriver un peu après
				if set[inst] then
					set[inst] = collect(inst)
				end
			end)
		end
	end
	for _, inst in CollectionService:GetTagged(tag) do
		add(inst)
	end
	CollectionService:GetInstanceAddedSignal(tag):Connect(add)
	CollectionService:GetInstanceRemovedSignal(tag):Connect(function(inst)
		set[inst] = nil
	end)
	return set
end

local rainbow = track("RainbowFX", skinParts)
local glitch = track("GlitchFX", skinParts)
local gradients = track("RarityGradient")

local GLITCH_COLORS = { Color3.fromRGB(170, 0, 255), Color3.fromRGB(0, 255, 230), Color3.fromRGB(255, 40, 120) }
local glitchTimer = 0

--------------------------------------------------------------------------------
-- Tapis roulant animé
--------------------------------------------------------------------------------
local stripes = {}
task.spawn(function()
	local map = Workspace:WaitForChild("NuggetMap", 30)
	local conveyor = map and map:WaitForChild("Conveyor", 30)
	local folder = conveyor and conveyor:WaitForChild("BeltStripes", 30)
	if not folder then
		return
	end
	task.wait(1)
	for _, p in folder:GetChildren() do
		table.insert(stripes, { Part = p, X = p.Position.X })
	end
end)
local BELT_SPEED = 168 / 26 -- longueur / temps de trajet (Config.Conveyor.TravelTime)
local BELT_MIN, BELT_MAX = -87, 87

--------------------------------------------------------------------------------
RunService.RenderStepped:Connect(function(dt)
	local t = os.clock()

	for _, parts in rainbow do
		if typeof(parts) == "table" then
			for i, p in parts do
				p.Color = Color3.fromHSV((t * 0.25 + i * 0.06) % 1, 0.7, 1)
			end
		end
	end

	glitchTimer += dt
	if glitchTimer > 0.08 then
		glitchTimer = 0
		for _, parts in glitch do
			if typeof(parts) == "table" then
				for _, p in parts do
					p.Color = GLITCH_COLORS[math.random(1, #GLITCH_COLORS)]
					p.Transparency = math.random() < 0.15 and 0.6 or 0
				end
			end
		end
	end

	for grad in gradients do
		grad.Rotation = (t * 120) % 360
	end

	for _, s in stripes do
		s.X += BELT_SPEED * dt
		if s.X > BELT_MAX then
			s.X -= (BELT_MAX - BELT_MIN)
		end
		local pos = s.Part.Position
		s.Part.CFrame = CFrame.new(s.X, pos.Y, pos.Z)
	end
end)

--------------------------------------------------------------------------------
-- Traduction du monde : étiquettes, ProximityPrompts, outils
-- + affichage des bons prompts (« Voler » pour les autres, « Vendre/Verrouiller » pour soi)
--------------------------------------------------------------------------------
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Locale = require(ReplicatedStorage:WaitForChild("Shared"):WaitForChild("Locale"))
local Lang = require(script.Parent:WaitForChild("Lang"))

local tracked = setmetatable({}, { __mode = "k" })

local function renderLabel(label)
	local key = label:GetAttribute("LocKey")
	if key == nil then
		return
	end
	local text = key == "" and "" or Lang.T(key, Locale.DecodeArgs(label:GetAttribute("LocArgs")))
	if label:GetAttribute("LocUpper") then
		text = Lang.Upper(text)
	end
	label.Text = text
end

local function renderPrompt(prompt)
	local action = prompt:GetAttribute("LocAction")
	if action then
		prompt.ActionText = Lang.T(action, Locale.DecodeArgs(prompt:GetAttribute("LocActionArgs")))
	end
	local object = prompt:GetAttribute("LocObject")
	if object then
		prompt.ObjectText = Lang.T(object)
	end
	local owner = prompt:GetAttribute("OwnerUserId")
	if prompt.Name == "StealPrompt" then
		prompt.Enabled = owner ~= player.UserId
	elseif prompt.Name == "SellPrompt" or prompt.Name == "LockPrompt" then
		prompt.Enabled = owner == player.UserId
	end
end

local function renderTool(tool)
	local name = tool:GetAttribute("LocName")
	if name then
		tool.Name = Lang.T(name)
	end
	local tip = tool:GetAttribute("LocTip")
	if tip then
		tool.ToolTip = Lang.T(tip)
	end
end

local function render(inst)
	local kind = tracked[inst]
	if kind == "label" then
		renderLabel(inst)
	elseif kind == "prompt" then
		renderPrompt(inst)
	elseif kind == "tool" then
		renderTool(inst)
	end
end

local function consider(inst)
	if tracked[inst] then
		return
	end
	local kind
	if (inst:IsA("TextLabel") or inst:IsA("TextButton")) and inst:GetAttribute("LocKey") ~= nil then
		kind = "label"
	elseif inst:IsA("ProximityPrompt") then
		kind = "prompt"
	elseif inst:IsA("Tool") and inst:GetAttribute("LocName") then
		kind = "tool"
	end
	if not kind then
		return
	end
	tracked[inst] = kind
	render(inst)
	inst.AttributeChanged:Connect(function()
		render(inst)
	end)
end

local function watch(root)
	for _, d in root:GetDescendants() do
		consider(d)
	end
	root.DescendantAdded:Connect(consider)
end

watch(Workspace)
watch(player) -- sac à dos (la batte)

Lang.Changed:Connect(function()
	for inst in tracked do
		if inst.Parent then
			render(inst)
		end
	end
end)
