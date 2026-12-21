--!nonstrict
-- Crée les RemoteEvents et fournit des raccourcis de notification.

local ReplicatedStorage = game:GetService("ReplicatedStorage")

local folder = ReplicatedStorage:FindFirstChild("Remotes")
if not folder then
	folder = Instance.new("Folder")
	folder.Name = "Remotes"
	folder.Parent = ReplicatedStorage
end

local function remote(className, name)
	local r = folder:FindFirstChild(name)
	if not r then
		r = Instance.new(className)
		r.Name = name
		r.Parent = folder
	end
	return r
end

local Net = {
	NotifyEvent = remote("RemoteEvent", "Notify"),
	BannerEvent = remote("RemoteEvent", "Banner"),
	RebirthFunction = remote("RemoteFunction", "Rebirth"),
	SetLanguageEvent = remote("RemoteEvent", "SetLanguage"),
	SfxEvent = remote("RemoteEvent", "Sfx"),
}

-- Bruitage 3D entendu par tous les joueurs proches (ex. Net.SfxAt("bonk", position)).
function Net.SfxAt(name, position)
	Net.SfxEvent:FireAllClients(name, position)
end

-- On envoie une clé de traduction + des arguments ; le client affiche sa langue.
-- kind : "info" | "success" | "error" | "warning" | "epic"
-- Exemple : Net.Notify(player, "success", "n.bought", "@nf:King|Gold")
function Net.Notify(player, kind, key, ...)
	Net.NotifyEvent:FireClient(player, key, { ... }, kind or "info")
end

function Net.NotifyAll(kind, key, ...)
	Net.NotifyEvent:FireAllClients(key, { ... }, kind or "info")
end

return Net
