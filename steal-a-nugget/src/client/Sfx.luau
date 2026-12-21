--!nonstrict
-- Bruitages du jeu (ModuleScript côté client).
-- Sfx.Play("coin")            -> son d'interface, renvoie false si le bruitage n'a pas d'ID
-- Sfx.PlayAt("bonk", position) -> son 3D placé dans le monde
-- Les ID se règlent dans Config.Audio.Sfx. Le serveur peut déclencher un son 3D avec Net.SfxAt.

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local SoundService = game:GetService("SoundService")
local Workspace = game:GetService("Workspace")

local Config = require(ReplicatedStorage:WaitForChild("Shared"):WaitForChild("Config"))

local Sfx = {}

local audio = Config.Audio or {}
local defs = audio.Sfx or {}

local group = Instance.new("SoundGroup")
group.Name = "SFX"
group.Volume = audio.SfxVolume or 0.8
group.Parent = SoundService

local templates = {}
for name, def in defs do
	if def.Id and def.Id ~= 0 then
		local s = Instance.new("Sound")
		s.Name = name
		s.SoundId = "rbxassetid://" .. tostring(def.Id)
		s.Volume = def.Volume or 0.5
		s.SoundGroup = group
		s.Parent = group -- préchargé, jamais joué directement
		templates[name] = s
	end
end

local lastPlayed = {}
local random = Random.new()

local function spawnSound(name, parent)
	local t = templates[name]
	if not t then
		return nil
	end
	-- anti-spam : le même son au plus toutes les 50 ms
	local now = os.clock()
	if lastPlayed[name] and now - lastPlayed[name] < 0.05 then
		return nil
	end
	lastPlayed[name] = now
	local s = t:Clone()
	s.PlaybackSpeed = 1 + random:NextNumber(-0.05, 0.05) -- légère variation, moins répétitif
	s.Parent = parent
	s.Ended:Once(function()
		s:Destroy()
	end)
	s:Play()
	return s
end

function Sfx.Play(name)
	return spawnSound(name, group) ~= nil
end

function Sfx.PlayAt(name, position)
	if not templates[name] or typeof(position) ~= "Vector3" then
		return false
	end
	local att = Instance.new("Attachment")
	att.WorldPosition = position
	att.Parent = Workspace.Terrain
	local s = spawnSound(name, att)
	if not s then
		att:Destroy()
		return false
	end
	s.RollOffMode = Enum.RollOffMode.InverseTapered
	s.RollOffMinDistance = 10
	s.RollOffMaxDistance = 90
	s.Destroying:Once(function()
		att:Destroy()
	end)
	return true
end

-- sons 3D envoyés par le serveur
local remote = ReplicatedStorage:WaitForChild("Remotes"):WaitForChild("Sfx", 30)
if remote then
	remote.OnClientEvent:Connect(function(name, position)
		Sfx.PlayAt(name, position)
	end)
end

return Sfx
