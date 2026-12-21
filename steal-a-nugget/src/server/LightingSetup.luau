--!nonstrict
-- Éclairage « premium » : fin d'après-midi dorée, bloom, atmosphère, nuages.
-- ⚠️ Lighting.Technology ne se règle pas par script : mets-le sur « Future »
-- à la main dans Studio (Explorer > Lighting > Technology).

local Lighting = game:GetService("Lighting")
local Workspace = game:GetService("Workspace")

local LightingSetup = {}

local function ensure(className, name, parent)
	local inst = parent:FindFirstChild(name)
	if not inst then
		inst = Instance.new(className)
		inst.Name = name
		inst.Parent = parent
	end
	return inst
end

function LightingSetup.Apply()
	Lighting.Brightness = 2.6
	Lighting.ClockTime = 15.3
	Lighting.GeographicLatitude = 35
	Lighting.Ambient = Color3.fromRGB(45, 42, 55)
	Lighting.OutdoorAmbient = Color3.fromRGB(125, 118, 135)
	Lighting.EnvironmentDiffuseScale = 1
	Lighting.EnvironmentSpecularScale = 1
	Lighting.GlobalShadows = true
	Lighting.ShadowSoftness = 0.25
	Lighting.ExposureCompensation = 0.1

	local atmosphere = ensure("Atmosphere", "NuggetAtmosphere", Lighting)
	atmosphere.Density = 0.3
	atmosphere.Offset = 0.25
	atmosphere.Color = Color3.fromRGB(215, 200, 235)
	atmosphere.Decay = Color3.fromRGB(110, 105, 130)
	atmosphere.Glare = 0.35
	atmosphere.Haze = 1.4

	local sky = Lighting:FindFirstChildOfClass("Sky") or ensure("Sky", "NuggetSky", Lighting)
	sky.SunAngularSize = 14
	sky.MoonAngularSize = 9

	local bloom = ensure("BloomEffect", "NuggetBloom", Lighting)
	bloom.Intensity = 0.8
	bloom.Size = 28
	bloom.Threshold = 1.6

	local cc = ensure("ColorCorrectionEffect", "NuggetColor", Lighting)
	cc.Saturation = 0.15
	cc.Contrast = 0.08
	cc.Brightness = 0.02
	cc.TintColor = Color3.fromRGB(255, 248, 238)

	local rays = ensure("SunRaysEffect", "NuggetSunRays", Lighting)
	rays.Intensity = 0.07
	rays.Spread = 0.8

	local dof = ensure("DepthOfFieldEffect", "NuggetDOF", Lighting)
	dof.FarIntensity = 0.12
	dof.FocusDistance = 60
	dof.InFocusRadius = 90
	dof.NearIntensity = 0

	local clouds = ensure("Clouds", "NuggetClouds", Workspace.Terrain)
	clouds.Cover = 0.5
	clouds.Density = 0.55
	clouds.Color = Color3.fromRGB(255, 245, 240)
end

return LightingSetup
