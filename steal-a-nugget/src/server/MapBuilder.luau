--!nonstrict
-- Génère toute la carte : sol, tapis roulant, friteuse, 8 bases, décor.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Workspace = game:GetService("Workspace")

local Locale = require(ReplicatedStorage.Shared.Locale)

local MapBuilder = {}

local PLOT_COLORS = {
	Color3.fromRGB(255, 90, 90),
	Color3.fromRGB(70, 200, 255),
	Color3.fromRGB(255, 170, 60),
	Color3.fromRGB(110, 120, 255),
	Color3.fromRGB(255, 230, 80),
	Color3.fromRGB(200, 110, 255),
	Color3.fromRGB(90, 220, 120),
	Color3.fromRGB(255, 110, 190),
}

local function part(parent, size, cf, color, material, extra)
	local p = Instance.new("Part")
	p.Anchored = true
	p.Size = size
	p.CFrame = cf
	p.Color = color
	p.Material = material or Enum.Material.SmoothPlastic
	p.TopSurface = Enum.SurfaceType.Smooth
	p.BottomSurface = Enum.SurfaceType.Smooth
	if extra then
		if extra.Shape then
			p.Shape = extra.Shape
			p.Size = size
		end
		for k, v in extra do
			if k ~= "Shape" then
				p[k] = v
			end
		end
	end
	p.Parent = parent
	return p
end

local function vcyl(parent, height, diam, cf, color, material, extra)
	extra = extra or {}
	extra.Shape = Enum.PartType.Cylinder
	return part(parent, Vector3.new(height, diam, diam), cf * CFrame.Angles(0, 0, math.pi / 2), color, material, extra)
end

local function ball(parent, diam, pos, color, material, extra)
	extra = extra or {}
	extra.Shape = Enum.PartType.Ball
	return part(parent, Vector3.one * diam, CFrame.new(pos), color, material, extra)
end

local function textLabel(parent, text, color, font)
	local l = Instance.new("TextLabel")
	l.BackgroundTransparency = 1
	l.Size = UDim2.fromScale(1, 1)
	l.Text = text
	l.TextColor3 = color
	l.TextScaled = true
	l.Font = font or Enum.Font.FredokaOne
	local s = Instance.new("UIStroke")
	s.Thickness = 3
	s.Color = Color3.fromRGB(20, 15, 30)
	s.Parent = l
	l.Parent = parent
	return l
end

local function billboard(parent, text, color, size, offset)
	local g = Instance.new("BillboardGui")
	g.Size = size
	g.StudsOffsetWorldSpace = offset
	g.MaxDistance = 120
	g.LightInfluence = 0
	g.Parent = parent
	local l = textLabel(g, text, color)
	return g, l
end

local function light(parent, color, brightness, range)
	local l = Instance.new("PointLight")
	l.Color = color
	l.Brightness = brightness
	l.Range = range
	l.Shadows = false
	l.Parent = parent
	return l
end

--------------------------------------------------------------------------------

local function buildPlot(root, index, center: Vector3)
	local color = PLOT_COLORS[index]
	local folder = Instance.new("Model")
	folder.Name = "Plot" .. index
	folder.Parent = root

	-- l'avant de la base (-Z local) regarde vers le tapis
	local toward = Vector3.new(0, 0, -math.sign(center.Z))
	local cf = CFrame.lookAt(center, center + toward)
	local function at(x, y, z)
		return cf * CFrame.new(x, y, z)
	end

	local wallColor = Color3.fromRGB(62, 64, 80)
	part(folder, Vector3.new(38, 1, 36), at(0, -0.5, 0), Color3.fromRGB(232, 228, 220), Enum.Material.Concrete)
	part(folder, Vector3.new(37, 0.2, 26), at(0, 0.1, 3), color:Lerp(Color3.new(0, 0, 0), 0.6), Enum.Material.Fabric)

	-- murs
	local back = part(folder, Vector3.new(38, 12, 1), at(0, 6, 17.5), wallColor, Enum.Material.Slate)
	part(folder, Vector3.new(1, 4, 36), at(18.5, 2, 0), wallColor, Enum.Material.Slate)
	part(folder, Vector3.new(1, 4, 36), at(-18.5, 2, 0), wallColor, Enum.Material.Slate)
	part(folder, Vector3.new(14, 4, 1), at(12, 2, -17.5), wallColor, Enum.Material.Slate)
	part(folder, Vector3.new(14, 4, 1), at(-12, 2, -17.5), wallColor, Enum.Material.Slate)

	-- liserés néon
	part(folder, Vector3.new(38.2, 0.3, 1.2), at(0, 12.15, 17.5), color, Enum.Material.Neon)
	part(folder, Vector3.new(1.2, 0.3, 36.2), at(18.5, 4.15, 0), color, Enum.Material.Neon)
	part(folder, Vector3.new(1.2, 0.3, 36.2), at(-18.5, 4.15, 0), color, Enum.Material.Neon)
	part(folder, Vector3.new(14.2, 0.3, 1.2), at(12, 4.15, -17.5), color, Enum.Material.Neon)
	part(folder, Vector3.new(14.2, 0.3, 1.2), at(-12, 4.15, -17.5), color, Enum.Material.Neon)

	-- portail (barrière d'énergie quand la base est verrouillée)
	for _, x in { -5.5, 5.5 } do
		part(folder, Vector3.new(1.2, 8, 1.6), at(x, 4, -17.5), Color3.fromRGB(45, 47, 60), Enum.Material.Metal)
		part(folder, Vector3.new(1.4, 0.4, 1.8), at(x, 8.2, -17.5), color, Enum.Material.Neon)
	end
	local gate = part(folder, Vector3.new(10, 8, 0.6), at(0, 4, -17.5), Color3.fromRGB(255, 70, 70), Enum.Material.ForceField, {
		Transparency = 1,
		CanCollide = false,
		CastShadow = false,
		Name = "Gate",
	})

	-- panneau du propriétaire
	local sign = Instance.new("SurfaceGui")
	sign.Face = Enum.NormalId.Front
	sign.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud
	sign.PixelsPerStud = 40
	sign.LightInfluence = 0
	sign.Parent = back
	local owner = textLabel(sign, "", color)
	Locale.Tag(owner, "plot.free")
	owner.Size = UDim2.fromScale(0.9, 0.42)
	owner.Position = UDim2.fromScale(0.05, 0.2)
	local sub = textLabel(sign, "", Color3.fromRGB(255, 255, 255))
	sub.Size = UDim2.fromScale(0.6, 0.18)
	sub.Position = UDim2.fromScale(0.2, 0.64)

	-- 24 socles (6 x 4)
	local slots, pedestals = {}, {}
	for i = 1, 24 do
		local col, row = (i - 1) % 6, (i - 1) // 6
		local x, z = -15 + col * 6, -6 + row * 6
		local ped = vcyl(folder, 1, 4.2, at(x, 0.5, z), Color3.fromRGB(240, 240, 246), Enum.Material.Marble)
		local ring = vcyl(folder, 0.25, 4.7, at(x, 0.12, z), color, Enum.Material.Neon, { CastShadow = false })
		slots[i] = at(x, 1, z)
		pedestals[i] = { Base = ped, Ring = ring }
	end

	-- bouton de verrouillage
	local lockPad = part(folder, Vector3.new(5, 0.4, 5), at(-12, 0.2, -12), Color3.fromRGB(255, 80, 80), Enum.Material.Neon, { Name = "LockPad" })
	local lockPrompt = Instance.new("ProximityPrompt")
	lockPrompt.Name = "LockPrompt"
	Locale.TagPrompt(lockPrompt, "prompt.lock", nil, "prompt.myBase")
	lockPrompt.HoldDuration = 0.25
	lockPrompt.MaxActivationDistance = 8
	lockPrompt.RequiresLineOfSight = false
	lockPrompt.Parent = lockPad
	local _, lockLabel = billboard(lockPad, "", Color3.fromRGB(255, 120, 120), UDim2.new(8, 0, 1.6, 0), Vector3.new(0, 3, 0))
	Locale.Tag(lockLabel, "lock.ready")

	-- zone de dépôt
	local deposit = part(folder, Vector3.new(6, 0.3, 6), at(12, 0.15, -12), Color3.fromRGB(80, 255, 140), Enum.Material.Neon, {
		Transparency = 0.25,
		CanCollide = false,
		CastShadow = false,
	})
	local _, depositLabel = billboard(deposit, "", Color3.fromRGB(120, 255, 160), UDim2.new(8, 0, 1.6, 0), Vector3.new(0, 3, 0))
	Locale.Tag(depositLabel, "world.deposit")

	local nuggets = Instance.new("Folder")
	nuggets.Name = "Nuggets"
	nuggets.Parent = folder

	return {
		Index = index,
		Model = folder,
		Color = color,
		CF = cf,
		HalfSize = Vector2.new(19, 18),
		Slots = slots,
		Pedestals = pedestals,
		Gate = gate,
		LockPrompt = lockPrompt,
		LockLabel = lockLabel,
		OwnerLabel = owner,
		SubLabel = sub,
		NuggetFolder = nuggets,
		SpawnCF = at(0, 3.5, -8),
		Owner = nil,
		LockedUntil = 0,
		LockCooldownUntil = 0,
	}
end

local function buildConveyor(root)
	local folder = Instance.new("Model")
	folder.Name = "Conveyor"
	folder.Parent = root

	part(folder, Vector3.new(176, 1, 10), CFrame.new(0, 0.5, 0), Color3.fromRGB(38, 38, 44), Enum.Material.Fabric)
	for _, z in { -5.5, 5.5 } do
		part(folder, Vector3.new(176, 1.8, 1), CFrame.new(0, 0.9, z), Color3.fromRGB(120, 125, 138), Enum.Material.Metal)
		part(folder, Vector3.new(176, 0.2, 0.35), CFrame.new(0, 1.9, z), Color3.fromRGB(255, 150, 40), Enum.Material.Neon, { CastShadow = false })
	end

	-- bandes du tapis (animées côté client)
	local stripes = Instance.new("Folder")
	stripes.Name = "BeltStripes"
	stripes.Parent = folder
	for x = -87, 87, 6 do
		part(stripes, Vector3.new(0.5, 0.05, 9.6), CFrame.new(x, 1.03, 0), Color3.fromRGB(70, 70, 80), Enum.Material.SmoothPlastic, {
			CanCollide = false,
			CanQuery = false,
			CastShadow = false,
		})
	end

	-- la friteuse géante (départ)
	local fryer = Instance.new("Model")
	fryer.Name = "Fryer"
	fryer.Parent = folder
	part(fryer, Vector3.new(14, 9, 16), CFrame.new(-94, 4.5, 0), Color3.fromRGB(55, 56, 66), Enum.Material.DiamondPlate)
	part(fryer, Vector3.new(14.6, 0.6, 16.6), CFrame.new(-94, 9.2, 0), Color3.fromRGB(150, 155, 165), Enum.Material.Metal)
	local oil = part(fryer, Vector3.new(12.5, 0.4, 14.5), CFrame.new(-94, 9.4, 0), Color3.fromRGB(255, 170, 40), Enum.Material.Neon, { CastShadow = false })
	light(oil, Color3.fromRGB(255, 160, 50), 2, 24)
	local bubbles = Instance.new("ParticleEmitter")
	bubbles.Texture = "rbxasset://textures/particles/smoke_main.dds"
	bubbles.Rate = 12
	bubbles.Lifetime = NumberRange.new(2, 3)
	bubbles.Speed = NumberRange.new(2, 4)
	bubbles.Size = NumberSequence.new(1.5, 5)
	bubbles.Transparency = NumberSequence.new(0.5, 1)
	bubbles.Color = ColorSequence.new(Color3.fromRGB(255, 230, 200))
	bubbles.EmissionDirection = Enum.NormalId.Top
	bubbles.Parent = oil
	local _, fryerLabel = billboard(oil, "", Color3.fromRGB(255, 200, 80), UDim2.new(18, 0, 3.5, 0), Vector3.new(0, 6, 0))
	Locale.Tag(fryerLabel, "world.fryer")

	-- sortie (fin du tapis)
	part(folder, Vector3.new(10, 7, 14), CFrame.new(94, 3.5, 0), Color3.fromRGB(45, 45, 55), Enum.Material.DiamondPlate)
	part(folder, Vector3.new(0.4, 5, 10), CFrame.new(88.9, 3.5, 0), Color3.fromRGB(150, 60, 255), Enum.Material.Neon, { CastShadow = false })

	return {
		Folder = folder,
		StartCF = CFrame.new(-84, 1, 0),
		EndCF = CFrame.new(84, 1, 0),
	}
end

local function buildScenery(root)
	local folder = Instance.new("Model")
	folder.Name = "Scenery"
	folder.Parent = root

	part(folder, Vector3.new(440, 4, 440), CFrame.new(0, -2, 0), Color3.fromRGB(96, 168, 72), Enum.Material.Grass)
	for _, z in { -15, 15 } do
		part(folder, Vector3.new(180, 0.2, 18), CFrame.new(0, 0.1, z), Color3.fromRGB(205, 200, 190), Enum.Material.Pavement)
	end

	-- lampadaires
	for _, z in { -22.5, 22.5 } do
		for _, x in { -84, -42, 0, 42, 84 } do
			vcyl(folder, 9, 0.45, CFrame.new(x, 4.5, z), Color3.fromRGB(40, 42, 50), Enum.Material.Metal)
			local head = ball(folder, 1.3, Vector3.new(x, 9.3, z), Color3.fromRGB(255, 225, 170), Enum.Material.Neon, { CastShadow = false })
			light(head, Color3.fromRGB(255, 210, 150), 1.4, 20)
		end
	end

	-- arbres autour de la zone de jeu
	local rng = Random.new(42)
	local greens = { Color3.fromRGB(70, 150, 60), Color3.fromRGB(90, 170, 70), Color3.fromRGB(60, 130, 70), Color3.fromRGB(120, 180, 70) }
	local planted = 0
	while planted < 45 do
		local x, z = rng:NextNumber(-200, 200), rng:NextNumber(-200, 200)
		if math.abs(x) > 105 or math.abs(z) > 70 then
			planted += 1
			local h = rng:NextNumber(6, 10)
			vcyl(folder, h, 1.5, CFrame.new(x, h / 2, z), Color3.fromRGB(110, 75, 45), Enum.Material.Wood)
			local g = greens[rng:NextInteger(1, #greens)]
			local d = rng:NextNumber(6, 9)
			ball(folder, d, Vector3.new(x, h + d * 0.25, z), g, Enum.Material.Grass)
			ball(folder, d * 0.75, Vector3.new(x + d * 0.35, h - d * 0.05, z + d * 0.2), g, Enum.Material.Grass)
			ball(folder, d * 0.7, Vector3.new(x - d * 0.3, h + d * 0.05, z - d * 0.25), g, Enum.Material.Grass)
		end
	end

	-- murs invisibles
	for _, def in { { 0, 215, 440, 1 }, { 0, -215, 440, 1 }, { 215, 0, 1, 440 }, { -215, 0, 1, 440 } } do
		part(folder, Vector3.new(def[3], 60, def[4]), CFrame.new(def[1], 30, def[2]), Color3.new(), nil, { Transparency = 1 })
	end

	local spawn = Instance.new("SpawnLocation")
	spawn.Anchored = true
	spawn.Size = Vector3.new(6, 0.2, 6)
	spawn.CFrame = CFrame.new(0, 0.3, 15)
	spawn.Transparency = 1
	spawn.CanCollide = false
	spawn.Neutral = true
	spawn.Duration = 0
	spawn.Parent = folder
	local decal = spawn:FindFirstChildOfClass("Decal")
	if decal then
		decal:Destroy()
	end
end

function MapBuilder.Build()
	local existing = Workspace:FindFirstChild("NuggetMap")
	if existing then
		existing:Destroy()
	end
	local root = Instance.new("Folder")
	root.Name = "NuggetMap"
	root.Parent = Workspace

	buildScenery(root)
	local conveyor = buildConveyor(root)

	local plots = {}
	local index = 0
	for _, x in { -63, -21, 21, 63 } do
		for _, z in { 42, -42 } do
			index += 1
			plots[index] = buildPlot(root, index, Vector3.new(x, 1, z))
		end
	end

	return { Plots = plots, Conveyor = conveyor }
end

return MapBuilder
