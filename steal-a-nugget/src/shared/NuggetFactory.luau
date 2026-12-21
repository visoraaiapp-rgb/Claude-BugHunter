--!nonstrict
-- Construit les nuggets en 3D : corps croustillant, visage, accessoires, mutations,
-- effets de rareté, étiquette.
-- Si ReplicatedStorage.NuggetKit existe (import de assets/3d/NuggetKit.glb, voir README),
-- le corps, la bouche et les accessoires utilisent ces vrais modèles 3D (MeshParts).
-- Sinon, tout est construit en pièces simples (aucun asset requis).

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local CollectionService = game:GetService("CollectionService")

local Config = require(script.Parent.Config)
local Util = require(script.Parent.Util)
local Locale = require(script.Parent.Locale)
local KitData = require(script.Parent.NuggetKitData)

local NuggetFactory = {}

local SKIN = Color3.fromRGB(222, 156, 62)
local BLACK = Color3.fromRGB(28, 22, 22)
local WHITE = Color3.fromRGB(250, 250, 250)
local GOLD = Color3.fromRGB(255, 200, 50)
local NEON = Enum.Material.Neon

local TEX_SPARKLE = "rbxasset://textures/particles/sparkles_main.dds"
local TEX_SMOKE = "rbxasset://textures/particles/smoke_main.dds"
local TEX_FIRE = "rbxasset://textures/particles/fire_main.dds"

--------------------------------------------------------------------------------
-- Builder : ajoute des pièces soudées au Root
--------------------------------------------------------------------------------
local Builder = {}
Builder.__index = Builder

local function newBuilder(model, root, s, look, kit)
	return setmetatable({ Model = model, Root = root, S = s, R = 1.1 * s, Look = look, Kit = kit }, Builder)
end

function Builder:Add(props, offset: CFrame)
	local p = Instance.new("Part")
	p.Anchored = false
	p.CanCollide = false
	p.CanQuery = false
	p.CanTouch = false
	p.Massless = true
	p.TopSurface = Enum.SurfaceType.Smooth
	p.BottomSurface = Enum.SurfaceType.Smooth
	p.Material = Enum.Material.SmoothPlastic
	if props.Shape then
		p.Shape = props.Shape
	end
	for k, v in props do
		if k ~= "Shape" then
			p[k] = v
		end
	end
	p.CFrame = self.Root.CFrame * offset
	local w = Instance.new("WeldConstraint")
	w.Part0 = self.Root
	w.Part1 = p
	w.Parent = p
	p.Parent = self.Model
	return p
end

local function merge(base, extra)
	if extra then
		for k, v in extra do
			base[k] = v
		end
	end
	return base
end

function Builder:Ball(diam, color, offset, extra)
	return self:Add(merge({ Shape = Enum.PartType.Ball, Size = Vector3.one * diam, Color = color }, extra), offset)
end

-- Cylindre vertical (l'axe des cylindres Roblox est X : on le redresse)
function Builder:Cyl(height, diam, color, offset, extra)
	return self:Add(
		merge({ Shape = Enum.PartType.Cylinder, Size = Vector3.new(height, diam, diam), Color = color }, extra),
		offset * CFrame.Angles(0, 0, math.pi / 2)
	)
end

-- Cylindre dont l'axe est horizontal (X)
function Builder:CylX(length, diam, color, offset, extra)
	return self:Add(merge({ Shape = Enum.PartType.Cylinder, Size = Vector3.new(length, diam, diam), Color = color }, extra), offset)
end

function Builder:Block(size, color, offset, extra)
	return self:Add(merge({ Size = size, Color = color }, extra), offset)
end

-- Position Z de la surface avant de la tête (avant = -Z)
function Builder:SurfaceZ(x, y)
	if self.Kit then -- corps 3D : ellipsoïde de base du maillage (le visage y est lissé)
		local e = KitData.Ellipsoid * self.S
		return -e.Z * math.sqrt(math.max(1 - (x / e.X) ^ 2 - (y / e.Y) ^ 2, 0))
	end
	return -math.sqrt(math.max(self.R * self.R - x * x - y * y, 0))
end

--------------------------------------------------------------------------------
-- Kit 3D (ReplicatedStorage.NuggetKit) : MeshParts nommés « <Pièce>__<Rôle> »
--------------------------------------------------------------------------------
local kitCache = nil

local function loadKit()
	if kitCache then
		return kitCache
	end
	local folder = ReplicatedStorage:FindFirstChild("NuggetKit")
	if not folder then
		return nil
	end
	local found = {}
	for _, d in folder:GetDescendants() do
		if d:IsA("MeshPart") then
			local acc, role = string.match(d.Name, "^(.-)__(.+)$")
			if acc then
				table.insert(found, { Acc = acc, Role = role, Template = d })
			end
		end
	end
	local body, smile
	for _, e in found do
		if e.Acc == "Body" then
			body = e.Template
		elseif e.Acc == "Smile" then
			smile = e.Template
		end
	end
	if not body or body.Size.Y <= 0 then
		warn("NuggetKit : pièce Body__Skin introuvable, modèles procéduraux utilisés")
		return nil
	end
	-- l'import peut changer l'échelle (unités) et l'orientation (avant ±Z) : on recale
	local k = KitData.BodySize.Y / body.Size.Y
	local flip = CFrame.new()
	if smile and body.CFrame:PointToObjectSpace(smile.Position).Z > 0 then
		flip = CFrame.Angles(0, math.pi, 0) -- l'avant du nugget est -Z
	end
	local kit = { Parts = {} }
	for _, e in found do
		local rel = body.CFrame:ToObjectSpace(e.Template.CFrame)
		local off = CFrame.new(KitData.BodyCenter) * flip * (CFrame.new(rel.Position * k) * rel.Rotation)
		e.Offset = off
		e.Size = e.Template.Size * k
		kit.Parts[e.Acc] = kit.Parts[e.Acc] or {}
		table.insert(kit.Parts[e.Acc], e)
	end
	kitCache = kit
	return kit
end

function Builder:KitPart(entry, props)
	local p = entry.Template:Clone()
	for _, c in p:GetChildren() do -- couleur/matière pilotées par le script
		if c:IsA("SurfaceAppearance") then
			c:Destroy()
		end
	end
	p.TextureID = ""
	p.Anchored = false
	p.CanCollide = false
	p.CanQuery = false
	p.CanTouch = false
	p.Massless = true
	p.CastShadow = true
	p.Material = Enum.Material.SmoothPlastic
	p.Reflectance = 0
	p.Transparency = 0
	for k, v in props do
		p[k] = v
	end
	p.Size = entry.Size * self.S
	local off = entry.Offset
	p.CFrame = self.Root.CFrame * CFrame.new(off.Position * self.S) * off.Rotation
	local w = Instance.new("WeldConstraint")
	w.Part0 = self.Root
	w.Part1 = p
	w.Parent = p
	p.Parent = self.Model
	return p
end

function Builder:Attachment(pos: Vector3)
	local a = Instance.new("Attachment")
	a.Position = pos
	a.Parent = self.Root
	return a
end

local function emitter(parent, props)
	local e = Instance.new("ParticleEmitter")
	e.LightEmission = 0.6
	for k, v in props do
		e[k] = v
	end
	e.Parent = parent
	return e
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

-- Petites boules posées sur le dessus de la tête (sauces, fromage...)
local function splats(b, color, count, size, seed, extra)
	local rng = Random.new(seed)
	local placed, tries = 0, 0
	while placed < count and tries < count * 6 do
		tries += 1
		local a = rng:NextNumber() * math.pi * 2
		local phi = rng:NextNumber(0.05, 1.05)
		local x = math.sin(phi) * math.cos(a) * b.R
		local y = math.cos(phi) * b.R
		local z = math.sin(phi) * math.sin(a) * b.R
		if not (z < -0.45 * b.R and y < 0.8 * b.R) then -- évite le visage
			placed += 1
			b:Ball(size * b.S * rng:NextNumber(0.75, 1.2), color, CFrame.new(x, y, z), merge({ Name = "Sauce" }, extra))
		end
	end
end

--------------------------------------------------------------------------------
-- Corps et visage
--------------------------------------------------------------------------------
local function buildBody(b)
	local s, look = b.S, b.Look
	local skin = {
		Name = "Skin",
		Material = look.SkinMaterial or Enum.Material.Sand, -- texture « panure »
		Transparency = look.SkinTransparency or 0,
		Reflectance = look.Reflectance or 0,
	}
	local color = look.Tint or SKIN
	if b.Kit then
		skin.Color = color
		b:KitPart(b.Kit.Parts.Body[1], skin)
		return
	end
	b:Ball(2.2 * s, color, CFrame.new(0, 0, 0), skin)
	b:Ball(1.6 * s, color, CFrame.new(0.75 * s, -0.3 * s, 0.35 * s), skin)
	b:Ball(1.6 * s, color, CFrame.new(-0.75 * s, -0.25 * s, 0.2 * s), skin)
	b:Ball(1.5 * s, color, CFrame.new(-0.2 * s, 0.35 * s, 0.55 * s), skin)
	b:Ball(1.4 * s, color, CFrame.new(0.15 * s, -0.5 * s, 0.45 * s), skin)
end

local function buildFace(b)
	local s, look = b.S, b.Look
	local face = look.Face or "Happy"
	for _, side in { -1, 1 } do
		local x, y = 0.38 * s * side, 0.28 * s
		local z = b:SurfaceZ(x, y) + 0.08 * s
		if face == "Robot" then
			b:Ball(0.5 * s, Color3.fromRGB(0, 255, 230), CFrame.new(x, y, z), { Material = NEON, Name = "Eye" })
		elseif face == "Sleepy" then
			b:Block(Vector3.new(0.42 * s, 0.07 * s, 0.07 * s), BLACK, CFrame.new(x, y - 0.02 * s, z - 0.12 * s))
		else
			b:Ball(0.56 * s, WHITE, CFrame.new(x, y, z), { Reflectance = 0.05, Name = "Eye" })
			b:Ball(0.3 * s, BLACK, CFrame.new(x, y - 0.03 * s, z - 0.18 * s))
			b:Ball(0.1 * s, WHITE, CFrame.new(x + 0.06 * s, y + 0.05 * s, z - 0.31 * s), { Material = NEON })
			if face == "Angry" then
				b:Block(
					Vector3.new(0.44 * s, 0.09 * s, 0.09 * s),
					BLACK,
					CFrame.new(x, y + 0.37 * s, z - 0.12 * s) * CFrame.Angles(0, 0, math.rad(20 * side))
				)
			end
		end
	end

	local mouthY = -0.2 * s
	if face == "Sleepy" then
		b:Ball(0.16 * s, BLACK, CFrame.new(0, mouthY, b:SurfaceZ(0, mouthY) + 0.02 * s))
	elseif face == "Robot" then
		b:Block(
			Vector3.new(0.5 * s, 0.1 * s, 0.08 * s),
			Color3.fromRGB(0, 255, 230),
			CFrame.new(0, mouthY, b:SurfaceZ(0, mouthY) - 0.01 * s),
			{ Material = NEON }
		)
	elseif b.Kit and b.Kit.Parts.Smile then
		b:KitPart(b.Kit.Parts.Smile[1], { Name = "Mouth", Color = BLACK })
	else
		for i = -2, 2 do
			local x = i * 0.09 * s
			local y = mouthY + (i * i) * 0.025 * s
			b:Ball(0.11 * s, BLACK, CFrame.new(x, y, b:SurfaceZ(x, y) + 0.02 * s))
		end
	end

	if face ~= "Robot" then -- joues roses
		for _, side in { -1, 1 } do
			local x, y = 0.62 * s * side, -0.02 * s
			b:Ball(0.24 * s, Color3.fromRGB(255, 120, 140), CFrame.new(x, y, b:SurfaceZ(x, y) + 0.06 * s), { Transparency = 0.35 })
		end
	end
end

--------------------------------------------------------------------------------
-- Accessoires
--------------------------------------------------------------------------------
local Accessories = {}

local function band(b, color, y, tails)
	local s = b.S
	local hr = math.sqrt(math.max(b.R * b.R - y * y, 0))
	b:Cyl(0.36 * s, hr * 2 + 0.22 * s, color, CFrame.new(0, y, 0), { Material = Enum.Material.Fabric })
	if tails then
		for _, side in { -1, 1 } do
			b:Block(
				Vector3.new(0.16 * s, 0.75 * s, 0.1 * s),
				color,
				CFrame.new(0.16 * s * side, y - 0.32 * s, hr + 0.06 * s) * CFrame.Angles(0, 0, math.rad(22 * side)),
				{ Material = Enum.Material.Fabric }
			)
		end
	end
end

function Accessories.Nightcap(b)
	local s, R = b.S, b.R
	local c = b.Look.AccessoryColor or Color3.fromRGB(70, 110, 220)
	local y0 = R * 0.72
	b:Cyl(0.35 * s, 1.9 * s, WHITE, CFrame.new(0, y0, 0), { Material = Enum.Material.Fabric })
	local m = { Material = Enum.Material.Fabric }
	b:Cyl(0.5 * s, 1.5 * s, c, CFrame.new(0.05 * s, y0 + 0.4 * s, 0) * CFrame.Angles(0, 0, math.rad(-8)), m)
	b:Cyl(0.5 * s, 1.0 * s, c, CFrame.new(0.22 * s, y0 + 0.8 * s, 0) * CFrame.Angles(0, 0, math.rad(-22)), m)
	b:Cyl(0.45 * s, 0.55 * s, c, CFrame.new(0.48 * s, y0 + 1.1 * s, 0) * CFrame.Angles(0, 0, math.rad(-42)), m)
	b:Ball(0.4 * s, WHITE, CFrame.new(0.74 * s, y0 + 1.25 * s, 0), m)
end

function Accessories.Crumbs(b)
	splats(b, Color3.fromRGB(170, 100, 30), 10, 0.28, 3, { Material = Enum.Material.Sand })
end

function Accessories.Steam(b)
	emitter(b:Attachment(Vector3.new(0, b.R, 0)), {
		Texture = TEX_SMOKE,
		Rate = 6,
		Lifetime = NumberRange.new(1, 1.6),
		Speed = NumberRange.new(2, 3),
		SpreadAngle = Vector2.new(15, 15),
		Size = NumberSequence.new({ NumberSequenceKeypoint.new(0, 0.4 * b.S), NumberSequenceKeypoint.new(1, 1.4 * b.S) }),
		Transparency = NumberSequence.new({ NumberSequenceKeypoint.new(0, 0.5), NumberSequenceKeypoint.new(1, 1) }),
		Color = ColorSequence.new(Color3.fromRGB(255, 255, 255)),
		LightEmission = 0,
	})
end

function Accessories.Headband(b)
	band(b, b.Look.AccessoryColor or Color3.fromRGB(230, 40, 50), 0.64 * b.S, false)
end

function Accessories.NinjaBand(b)
	band(b, Color3.fromRGB(25, 25, 30), 0.6 * b.S, true)
end

function Accessories.Bandana(b)
	band(b, Color3.fromRGB(200, 30, 40), 0.66 * b.S, true)
end

function Accessories.Eyepatch(b)
	local s = b.S
	local x, y = -0.38 * s, 0.28 * s
	local z = b:SurfaceZ(x, y) - 0.15 * s
	b:CylX(0.08 * s, 0.62 * s, BLACK, CFrame.new(x, y, z) * CFrame.Angles(0, math.pi / 2, 0))
	local hr = math.sqrt(math.max(b.R * b.R - 0.45 * s * 0.45 * s, 0))
	b:Cyl(0.08 * s, hr * 2 + 0.08 * s, BLACK, CFrame.new(0, 0.42 * s, 0) * CFrame.Angles(0, 0, math.rad(-14)))
end

function Accessories.Sunglasses(b)
	local s = b.S
	local y = 0.28 * s
	for _, side in { -1, 1 } do
		local x = 0.38 * s * side
		b:Block(Vector3.new(0.62 * s, 0.38 * s, 0.08 * s), Color3.fromRGB(15, 15, 20), CFrame.new(x, y, b:SurfaceZ(x, y) - 0.2 * s), { Reflectance = 0.5 })
	end
	b:Block(Vector3.new(0.22 * s, 0.07 * s, 0.07 * s), Color3.fromRGB(15, 15, 20), CFrame.new(0, y + 0.08 * s, b:SurfaceZ(0, y) - 0.2 * s))
end

function Accessories.Headphones(b)
	local s, R = b.S, b.R
	local c = Color3.fromRGB(30, 30, 36)
	local glow = b.Look.AccessoryColor or Color3.fromRGB(0, 220, 255)
	b:Block(Vector3.new(1.3 * s, 0.18 * s, 0.32 * s), c, CFrame.new(0, R + 0.12 * s, 0))
	for _, side in { -1, 1 } do
		b:Block(Vector3.new(0.18 * s, 1.0 * s, 0.32 * s), c, CFrame.new(side * 0.88 * s, 0.78 * s, 0) * CFrame.Angles(0, 0, side * math.rad(28)))
		b:CylX(0.4 * s, 0.85 * s, c, CFrame.new(side * (R + 0.05 * s), 0.15 * s, 0))
		b:CylX(0.42 * s, 0.5 * s, glow, CFrame.new(side * (R + 0.07 * s), 0.15 * s, 0), { Material = NEON })
	end
end

function Accessories.KnightHelmet(b)
	local s = b.S
	local grey = Color3.fromRGB(175, 180, 190)
	local m = { Material = Enum.Material.Metal, Reflectance = 0.2 }
	b:Cyl(0.5 * s, 2.2 * s, grey, CFrame.new(0, 0.85 * s, 0), m)
	b:Ball(1.9 * s, grey, CFrame.new(0, 0.95 * s, 0.05 * s), m)
	local red = Color3.fromRGB(210, 30, 40)
	b:Ball(0.45 * s, red, CFrame.new(0, 2.0 * s, 0.1 * s), { Material = Enum.Material.Fabric })
	b:Ball(0.4 * s, red, CFrame.new(0, 1.85 * s, 0.42 * s), { Material = Enum.Material.Fabric })
	b:Ball(0.35 * s, red, CFrame.new(0, 1.62 * s, 0.68 * s), { Material = Enum.Material.Fabric })
end

function Accessories.WizardHat(b)
	local s, R = b.S, b.R
	local c = b.Look.AccessoryColor or Color3.fromRGB(110, 60, 200)
	local y0 = R * 0.8
	local m = { Material = Enum.Material.Fabric }
	b:Cyl(0.12 * s, 2.7 * s, c, CFrame.new(0, y0, 0), m)
	local base = CFrame.new(0, y0, 0) * CFrame.Angles(0, 0, math.rad(-12))
	b:Cyl(0.15 * s, 1.64 * s, GOLD, base * CFrame.new(0, 0.12 * s, 0), { Material = Enum.Material.Foil })
	b:Cyl(0.55 * s, 1.6 * s, c, base * CFrame.new(0, 0.3 * s, 0), m)
	b:Cyl(0.55 * s, 1.2 * s, c, base * CFrame.new(0, 0.8 * s, 0), m)
	b:Cyl(0.55 * s, 0.8 * s, c, base * CFrame.new(0, 1.3 * s, 0), m)
	b:Cyl(0.5 * s, 0.42 * s, c, base * CFrame.new(0, 1.75 * s, 0), m)
	local star = b:Ball(0.36 * s, Color3.fromRGB(255, 230, 80), base * CFrame.new(0, 2.05 * s, 0), { Material = NEON })
	light(star, Color3.fromRGB(255, 220, 120), 1, 6)
end

function Accessories.SpaceHelmet(b)
	local s = b.S
	b:Ball(3.0 * s, Color3.fromRGB(200, 230, 255), CFrame.new(0, 0.1 * s, 0), {
		Material = Enum.Material.Glass,
		Transparency = 0.7,
		Reflectance = 0.25,
	})
	b:Cyl(0.35 * s, 2.5 * s, WHITE, CFrame.new(0, -1.05 * s, 0), { Material = Enum.Material.Metal })
	b:Cyl(0.6 * s, 0.08 * s, WHITE, CFrame.new(0.6 * s, 1.75 * s, 0), { Material = Enum.Material.Metal })
	b:Ball(0.18 * s, Color3.fromRGB(255, 70, 70), CFrame.new(0.6 * s, 2.1 * s, 0), { Material = NEON })
end

function Accessories.Cape(b)
	local s, R = b.S, b.R
	local c = b.Look.AccessoryColor or Color3.fromRGB(200, 20, 40)
	b:Block(Vector3.new(2.1 * s, 2.3 * s, 0.1 * s), c, CFrame.new(0, -0.2 * s, R * 1.28) * CFrame.Angles(math.rad(10), 0, 0), {
		Material = Enum.Material.Fabric,
	})
	b:Block(Vector3.new(2.2 * s, 0.25 * s, 0.25 * s), GOLD, CFrame.new(0, 0.85 * s, R * 1.2), { Material = Enum.Material.Foil })
end

function Accessories.Fangs(b)
	local s = b.S
	for _, side in { -1, 1 } do
		local x, y = 0.12 * s * side, -0.32 * s
		b:Block(Vector3.new(0.08 * s, 0.17 * s, 0.08 * s), WHITE, CFrame.new(x, y, b:SurfaceZ(x, y) - 0.02 * s))
	end
end

function Accessories.Antenna(b)
	local s, R = b.S, b.R
	b:Cyl(0.7 * s, 0.08 * s, Color3.fromRGB(150, 155, 165), CFrame.new(0, R + 0.3 * s, 0), { Material = Enum.Material.Metal })
	local tip = b:Ball(0.26 * s, Color3.fromRGB(255, 50, 50), CFrame.new(0, R + 0.7 * s, 0), { Material = NEON })
	light(tip, Color3.fromRGB(255, 60, 60), 1.5, 6)
end

function Accessories.Crown(b)
	local s, R = b.S, b.R
	local m = { Material = Enum.Material.Foil, Reflectance = 0.25 }
	local y = R + 0.02 * s
	local gems = { Color3.fromRGB(255, 40, 70), Color3.fromRGB(40, 150, 255), Color3.fromRGB(60, 230, 120) }
	b:Cyl(0.38 * s, 1.3 * s, GOLD, CFrame.new(0, y, 0), m)
	for i = 0, 4 do
		local a = i / 5 * math.pi * 2
		local cx, cz = math.cos(a) * 0.55 * s, math.sin(a) * 0.55 * s
		b:Block(Vector3.new(0.2 * s, 0.45 * s, 0.2 * s), GOLD, CFrame.new(cx, y + 0.35 * s, cz) * CFrame.Angles(0, a, math.rad(45)), m)
		b:Ball(0.17 * s, gems[i % 3 + 1], CFrame.new(cx, y + 0.64 * s, cz), { Material = NEON })
	end
end

function Accessories.Halo(b)
	local s, R = b.S, b.R
	local c = Color3.fromRGB(255, 235, 130)
	for i = 0, 13 do
		local a = i / 14 * math.pi * 2
		b:Ball(0.24 * s, c, CFrame.new(math.cos(a) * 0.72 * s, R + 0.8 * s, math.sin(a) * 0.72 * s), { Material = NEON })
	end
	light(b.Root, c, 1.2, 10)
end

function Accessories.Horns(b)
	local s, R = b.S, b.R
	local c = b.Look.AccessoryColor or Color3.fromRGB(120, 20, 20)
	for _, side in { -1, 1 } do
		local base = CFrame.new(side * 0.55 * s, R * 0.85, 0) * CFrame.Angles(0, 0, -side * math.rad(25))
		b:Cyl(0.8 * s, 0.3 * s, c, base)
		b:Ball(0.24 * s, Color3.fromRGB(240, 230, 210), base * CFrame.new(0, 0.45 * s, 0))
	end
end

function Accessories.Wings(b)
	local s = b.S
	local c = b.Look.AccessoryColor or WHITE
	for _, side in { -1, 1 } do
		local base = CFrame.new(side * 0.9 * s, 0.35 * s, 0.7 * s) * CFrame.Angles(0, side * math.rad(-25), side * math.rad(-18))
		b:Block(Vector3.new(1.7 * s, 0.9 * s, 0.1 * s), c, base * CFrame.new(side * 0.75 * s, 0.25 * s, 0))
		b:Block(Vector3.new(1.3 * s, 0.6 * s, 0.1 * s), c, base * CFrame.new(side * 0.6 * s, -0.35 * s, 0.03 * s))
	end
end

function Accessories.Flame(b)
	local f = Instance.new("Fire")
	f.Size = 3 * b.S
	f.Heat = 6
	f.Color = Color3.fromRGB(255, 140, 30)
	f.SecondaryColor = Color3.fromRGB(255, 60, 20)
	f.Parent = b.Root
	light(b.Root, Color3.fromRGB(255, 140, 40), 1.5, 10)
end

function Accessories.Cheese(b)
	local s, R = b.S, b.R
	local yellow = Color3.fromRGB(255, 205, 50)
	local m = { Material = Enum.Material.SmoothPlastic, Reflectance = 0.08 }
	b:Cyl(0.22 * s, 1.7 * s, yellow, CFrame.new(0, R * 0.9, 0.08 * s), m)
	for i = 0, 5 do
		local a = i / 6 * math.pi * 2 + 0.3
		local x, z = math.cos(a) * 0.78 * s, math.sin(a) * 0.78 * s
		b:Cyl((0.35 + (i % 3) * 0.12) * s, 0.2 * s, yellow, CFrame.new(x, R * 0.72, z), m)
	end
end

function Accessories.AuraStars(b)
	emitter(b.Root, {
		Texture = TEX_SPARKLE,
		Rate = 10,
		Lifetime = NumberRange.new(1, 1.8),
		Speed = NumberRange.new(0.5, 1.2),
		SpreadAngle = Vector2.new(180, 180),
		Size = NumberSequence.new({ NumberSequenceKeypoint.new(0, 0.5 * b.S), NumberSequenceKeypoint.new(1, 0) }),
		Color = ColorSequence.new(Color3.fromRGB(255, 240, 180), Color3.fromRGB(180, 140, 255)),
		LightEmission = 1,
		Rotation = NumberRange.new(0, 360),
	})
end

function Accessories.BlackHole(b)
	local s = b.S
	local c = Color3.fromRGB(170, 80, 255)
	local tilt = CFrame.Angles(math.rad(70), 0, math.rad(15))
	for i = 0, 23 do
		local a = i / 24 * math.pi * 2
		b:Ball(0.22 * s, c, tilt * CFrame.new(math.cos(a) * 1.7 * s, math.sin(a) * 1.7 * s, 0), { Material = NEON, Transparency = 0.2 })
	end
	emitter(b.Root, {
		Texture = TEX_SPARKLE,
		Rate = 30,
		Lifetime = NumberRange.new(0.6, 0.9),
		Speed = NumberRange.new(3, 4),
		Shape = Enum.ParticleEmitterShape.Sphere,
		ShapeInOut = Enum.ParticleEmitterShapeInOut.Inward,
		ShapeStyle = Enum.ParticleEmitterShapeStyle.Surface,
		Size = NumberSequence.new(0.3 * s, 0),
		Color = ColorSequence.new(c, Color3.fromRGB(40, 0, 80)),
		LightEmission = 1,
	})
	light(b.Root, c, 2, 12)
end

-- Version 3D (kit) des accessoires : couleur et matière par rôle
local ACCENT_DEFAULT = {
	Nightcap = Color3.fromRGB(70, 110, 220),
	WizardHat = Color3.fromRGB(110, 60, 200),
	Horns = Color3.fromRGB(120, 20, 20),
	Wings = WHITE,
	Cape = Color3.fromRGB(200, 20, 40),
	Headband = Color3.fromRGB(230, 40, 50),
}
local ACCENT_FIXED = { -- comme la version procédurale : couleur imposée
	NinjaBand = Color3.fromRGB(25, 25, 30),
	Bandana = Color3.fromRGB(200, 30, 40),
}
local FABRIC = { Nightcap = true, WizardHat = true, Cape = true, Headband = true, NinjaBand = true, Bandana = true }

local function roleProps(b, acc, role)
	local look = b.Look
	if role == "Gold" then
		return { Color = GOLD, Material = Enum.Material.Foil, Reflectance = 0.25 }
	elseif role == "GemRed" then
		return { Color = Color3.fromRGB(255, 40, 70), Material = NEON }
	elseif role == "GemBlue" then
		return { Color = Color3.fromRGB(40, 150, 255), Material = NEON }
	elseif role == "GemGreen" then
		return { Color = Color3.fromRGB(60, 230, 120), Material = NEON }
	elseif role == "Accent" then
		local c = ACCENT_FIXED[acc] or look.AccessoryColor or ACCENT_DEFAULT[acc] or WHITE
		return { Color = c, Material = FABRIC[acc] and Enum.Material.Fabric or Enum.Material.SmoothPlastic }
	elseif role == "Dark" then
		if acc == "Sunglasses" then
			return { Color = Color3.fromRGB(15, 15, 20), Reflectance = 0.5 }
		end
		return { Color = Color3.fromRGB(30, 30, 36) }
	elseif role == "White" then
		return { Color = WHITE, Material = Enum.Material.Fabric }
	elseif role == "Metal" then
		return { Color = Color3.fromRGB(175, 180, 190), Material = Enum.Material.Metal, Reflectance = 0.2 }
	elseif role == "Glow" then
		local c = Color3.fromRGB(255, 235, 130)
		if acc == "Headphones" then
			c = look.AccessoryColor or Color3.fromRGB(0, 220, 255)
		elseif acc == "WizardHat" then
			c = Color3.fromRGB(255, 230, 80)
		end
		return { Color = c, Material = NEON }
	elseif role == "Plume" then
		return { Color = Color3.fromRGB(210, 30, 40), Material = Enum.Material.Fabric }
	elseif role == "Bone" then
		return { Color = Color3.fromRGB(240, 230, 210) }
	elseif role == "Cheese" then
		return { Color = Color3.fromRGB(255, 205, 50), Reflectance = 0.08 }
	end
	return { Color = WHITE }
end

local function buildKitAccessory(b, name)
	for _, entry in b.Kit.Parts[name] do
		local props = roleProps(b, name, entry.Role)
		props.Name = name
		local p = b:KitPart(entry, props)
		if name == "WizardHat" and entry.Role == "Glow" then
			light(p, Color3.fromRGB(255, 220, 120), 1, 6)
		end
	end
	if name == "Halo" then
		light(b.Root, Color3.fromRGB(255, 235, 130), 1.2, 10)
	end
end

--------------------------------------------------------------------------------
-- Mutations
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

local MutationFX = {}

function MutationFX.Ketchup(b)
	splats(b, Color3.fromRGB(195, 20, 20), 7, 0.42, 11, { Reflectance = 0.12 })
end

function MutationFX.Mayo(b)
	splats(b, Color3.fromRGB(255, 250, 232), 10, 0.3, 21, { Reflectance = 0.15 })
end

function MutationFX.BBQ(b)
	for _, p in skinParts(b.Model) do
		p.Color = Color3.fromRGB(115, 55, 25)
	end
	local top = b:Attachment(Vector3.new(0, b.R, 0))
	emitter(top, {
		Texture = TEX_SMOKE,
		Rate = 5,
		Lifetime = NumberRange.new(1.5, 2.5),
		Speed = NumberRange.new(1.5, 2.5),
		Size = NumberSequence.new(0.6 * b.S, 2 * b.S),
		Transparency = NumberSequence.new(0.6, 1),
		Color = ColorSequence.new(Color3.fromRGB(90, 85, 80)),
		LightEmission = 0,
	})
	emitter(b.Root, {
		Texture = TEX_FIRE,
		Rate = 8,
		Lifetime = NumberRange.new(0.5, 1),
		Speed = NumberRange.new(1, 3),
		Size = NumberSequence.new(0.15 * b.S, 0),
		Color = ColorSequence.new(Color3.fromRGB(255, 160, 40), Color3.fromRGB(255, 60, 20)),
		LightEmission = 1,
	})
end

function MutationFX.Gold(b)
	for _, p in skinParts(b.Model) do
		p.Color = Color3.fromRGB(255, 195, 45)
		p.Material = Enum.Material.Foil
		p.Reflectance = 0.3
	end
	emitter(b.Root, {
		Texture = TEX_SPARKLE,
		Rate = 8,
		Lifetime = NumberRange.new(0.8, 1.4),
		Speed = NumberRange.new(0.5, 1),
		SpreadAngle = Vector2.new(180, 180),
		Size = NumberSequence.new(0.4 * b.S, 0),
		Color = ColorSequence.new(Color3.fromRGB(255, 220, 90)),
		LightEmission = 1,
	})
	light(b.Root, Color3.fromRGB(255, 200, 60), 1.4, 10)
end

function MutationFX.Rainbow(b)
	for _, p in skinParts(b.Model) do
		p.Material = Enum.Material.SmoothPlastic
		p.Reflectance = 0.12
	end
	CollectionService:AddTag(b.Model, "RainbowFX") -- animé côté client
	light(b.Root, Color3.fromRGB(255, 255, 255), 1.2, 10)
end

function MutationFX.Glitch(b)
	for _, p in skinParts(b.Model) do
		p.Material = NEON
		p.Color = Color3.fromRGB(170, 0, 255)
	end
	CollectionService:AddTag(b.Model, "GlitchFX")
end

function MutationFX.Frost(b)
	for _, p in skinParts(b.Model) do
		p.Material = Enum.Material.Ice
		p.Color = Color3.fromRGB(175, 225, 255)
		p.Reflectance = 0.2
	end
	emitter(b.Root, {
		Texture = TEX_SPARKLE,
		Rate = 6,
		Lifetime = NumberRange.new(1.5, 2),
		Speed = NumberRange.new(0.3, 0.8),
		Acceleration = Vector3.new(0, -1, 0),
		SpreadAngle = Vector2.new(180, 180),
		Size = NumberSequence.new(0.25 * b.S, 0),
		Color = ColorSequence.new(Color3.fromRGB(220, 245, 255)),
		LightEmission = 0.8,
	})
end

local function applyRarityFX(b, rarity)
	if rarity.Order >= 4 then
		emitter(b.Root, {
			Texture = TEX_SPARKLE,
			Rate = rarity.Order,
			Lifetime = NumberRange.new(1, 1.5),
			Speed = NumberRange.new(0.3, 0.8),
			SpreadAngle = Vector2.new(180, 180),
			Size = NumberSequence.new(0.3 * b.S, 0),
			Color = ColorSequence.new(rarity.Color),
			LightEmission = 1,
		})
	end
	if rarity.Order >= 5 then
		light(b.Root, rarity.Color, 1, 9)
	end
end

--------------------------------------------------------------------------------
-- API publique
--------------------------------------------------------------------------------

-- Modèle 3D personnalisé optionnel : ReplicatedStorage.NuggetModels.<Id>
local function buildCustom(b, template)
	local clone = template:Clone()
	local cf, size = clone:GetBoundingBox()
	clone:PivotTo(b.Root.CFrame * cf:ToObjectSpace(clone:GetPivot()))
	for _, d in clone:GetDescendants() do
		if d:IsA("BasePart") then
			d.Anchored = false
			d.CanCollide = false
			d.CanTouch = false
			d.CanQuery = false
			d.Massless = true
			local w = Instance.new("WeldConstraint")
			w.Part0 = b.Root
			w.Part1 = d
			w.Parent = d
		end
	end
	clone.Parent = b.Model
	b.Model:SetAttribute("HalfHeight", size.Y / 2)
end

function NuggetFactory.Build(nuggetId: string, mutationId: string?): Model
	local def = Config.NuggetById[nuggetId]
	assert(def, "Nugget inconnu : " .. tostring(nuggetId))
	local rarity = Config.RarityById[def.Rarity]
	local mutation = Config.MutationById[mutationId or "None"] or Config.MutationById.None
	local look = def.Look or {}
	local s = rarity.Scale * (look.Scale or 1)

	local model = Instance.new("Model")
	model.Name = def.Id
	model:SetAttribute("NuggetId", def.Id)
	model:SetAttribute("Rarity", def.Rarity)
	model:SetAttribute("Mutation", mutation.Id)
	local folder = ReplicatedStorage:FindFirstChild("NuggetModels")
	local template = folder and folder:FindFirstChild(def.Id)
	local custom = template and template:IsA("Model")
	local kit = not custom and loadKit() or nil
	model:SetAttribute("HalfHeight", (kit and KitData.HalfHeight or 1.1) * s)

	local root = Instance.new("Part")
	root.Name = "Root"
	root.Size = Vector3.new(2.6, 2.4, 2.6) * s
	root.Transparency = 1
	root.Anchored = true
	root.CanCollide = false
	root.CanTouch = false
	root.CanQuery = true
	root.Parent = model
	model.PrimaryPart = root

	local b = newBuilder(model, root, s, look, kit)
	if custom then
		buildCustom(b, template)
	else
		buildBody(b)
		buildFace(b)
		for _, name in look.Accessories or {} do
			local fn = Accessories[name]
			if kit and kit.Parts[name] then
				buildKitAccessory(b, name)
			elseif fn then
				fn(b)
			else
				warn("Accessoire inconnu :", name)
			end
		end
		if look.Glitch then
			CollectionService:AddTag(model, "GlitchFX")
		end
	end

	local fx = MutationFX[mutation.Id]
	if fx then
		fx(b)
	end
	applyRarityFX(b, rarity)
	return model
end

local function label(parent, text, color, order, height, font)
	local l = Instance.new("TextLabel")
	l.BackgroundTransparency = 1
	l.Size = UDim2.new(1, 0, height, 0)
	l.Text = text
	l.TextColor3 = color
	l.TextScaled = true
	l.Font = font or Enum.Font.FredokaOne
	l.LayoutOrder = order
	local stroke = Instance.new("UIStroke")
	stroke.Thickness = 1.6
	stroke.Color = Color3.fromRGB(15, 10, 20)
	stroke.Parent = l
	l.Parent = parent
	return l
end

-- Étiquette flottante : mutation, nom, rareté, revenu (et prix sur le tapis)
function NuggetFactory.AttachBillboard(model: Model, opts)
	opts = opts or {}
	local def = Config.NuggetById[model:GetAttribute("NuggetId")]
	local rarity = Config.RarityById[def.Rarity]
	local mutation = Config.MutationById[model:GetAttribute("Mutation")] or Config.MutationById.None
	local hh = model:GetAttribute("HalfHeight") or 1.5

	local gui = Instance.new("BillboardGui")
	gui.Name = "Info"
	gui.Size = UDim2.new(7, 0, opts.ShowPrice and 3.2 or 2.6, 0)
	gui.StudsOffsetWorldSpace = Vector3.new(0, hh * 1.9 + 1.4, 0)
	gui.MaxDistance = 75
	gui.LightInfluence = 0
	gui.AlwaysOnTop = false

	local layout = Instance.new("UIListLayout")
	layout.SortOrder = Enum.SortOrder.LayoutOrder
	layout.VerticalAlignment = Enum.VerticalAlignment.Bottom
	layout.HorizontalAlignment = Enum.HorizontalAlignment.Center
	layout.Parent = gui

	local lines = 3 + (mutation.Id ~= "None" and 1 or 0) + (opts.ShowPrice and 1 or 0)
	local h = 1 / lines

	-- textes traduits côté client (attributs LocKey / LocArgs)
	if mutation.Id ~= "None" then
		Locale.Tag(label(gui, "", mutation.Color, 1, h), "m:" .. mutation.Id)
	end
	Locale.Tag(label(gui, "", Color3.new(1, 1, 1), 2, h), "n:" .. def.Id)

	local r = label(gui, "", Color3.new(1, 1, 1), 3, h)
	Locale.Tag(r, "r:" .. def.Rarity)
	r:SetAttribute("LocUpper", true)
	r.Text = string.upper(r.Text)
	local grad = Instance.new("UIGradient")
	if rarity.Rainbow then
		grad.Color = ColorSequence.new({
			ColorSequenceKeypoint.new(0, Color3.fromRGB(255, 70, 70)),
			ColorSequenceKeypoint.new(0.2, Color3.fromRGB(255, 200, 60)),
			ColorSequenceKeypoint.new(0.4, Color3.fromRGB(80, 255, 120)),
			ColorSequenceKeypoint.new(0.6, Color3.fromRGB(70, 200, 255)),
			ColorSequenceKeypoint.new(0.8, Color3.fromRGB(170, 90, 255)),
			ColorSequenceKeypoint.new(1, Color3.fromRGB(255, 70, 200)),
		})
		CollectionService:AddTag(grad, "RarityGradient")
	else
		grad.Color = ColorSequence.new(rarity.Color, rarity.Color:Lerp(Color3.new(1, 1, 1), 0.45))
		grad.Rotation = 90
	end
	grad.Parent = r

	label(gui, "+" .. Util.Money(Config.GetIncome(def.Id, mutation.Id)) .. "/s", Color3.fromRGB(110, 255, 130), 4, h)
	if opts.ShowPrice then
		label(gui, Util.Money(Config.GetPrice(def.Id, mutation.Id)), Color3.fromRGB(255, 215, 70), 5, h)
	end

	gui.Parent = model.PrimaryPart
	return gui
end

return NuggetFactory
