--!strict
-- Musique de fond officielle, jouée en boucle côté client.
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local SoundService = game:GetService("SoundService")

local Config = require(ReplicatedStorage:WaitForChild("Shared"):WaitForChild("Config"))

local id = Config.Audio and Config.Audio.MusicId or 0
if id == 0 then
	return
end

local music = Instance.new("Sound")
music.Name = "StealANuggetTheme"
music.SoundId = "rbxassetid://" .. tostring(id)
music.Looped = true
music.Volume = Config.Audio.MusicVolume
music.Parent = SoundService
music:Play()
