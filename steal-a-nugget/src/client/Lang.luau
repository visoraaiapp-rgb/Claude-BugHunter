--!nonstrict
-- Langue du joueur côté client (ModuleScript partagé par UI et FX).

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Locale = require(ReplicatedStorage:WaitForChild("Shared"):WaitForChild("Locale"))

local player = Players.LocalPlayer
local Lang = {}

local changed = Instance.new("BindableEvent")
Lang.Changed = changed.Event

function Lang.Current()
	local lang = player:GetAttribute("Lang")
	if lang == nil then
		lang = Locale.FromLocaleId(player.LocaleId)
	end
	return Locale.Normalize(lang)
end

-- Majuscules qui gèrent les accents français (string.upper ne le fait pas)
local ACCENTS = { ["é"] = "É", ["è"] = "È", ["ê"] = "Ê", ["à"] = "À", ["â"] = "Â", ["ç"] = "Ç", ["ô"] = "Ô", ["û"] = "Û", ["ù"] = "Ù", ["î"] = "Î", ["ï"] = "Ï" }
function Lang.Upper(s)
	s = string.upper(s)
	for lower, upper in ACCENTS do
		s = string.gsub(s, lower, upper)
	end
	return s
end

function Lang.T(key, args)
	return Locale.Get(Lang.Current(), key, args)
end

-- Associe un TextLabel/TextButton à une clé : il se met à jour si la langue change.
-- `args` peut être une table ou une fonction qui renvoie une table.
local bound = setmetatable({}, { __mode = "k" })

local function render(label, b)
	local args = b.Args
	if typeof(args) == "function" then
		args = args()
	end
	local text = Lang.T(b.Key, args)
	if b.Upper then
		text = Lang.Upper(text)
	end
	label.Text = text
end

function Lang.Bind(label, key, args, upper)
	local b = { Key = key, Args = args, Upper = upper }
	bound[label] = b
	render(label, b)
	return label
end

function Lang.Set(lang)
	lang = Locale.Normalize(lang)
	player:SetAttribute("Lang", lang) -- effet immédiat en local
	ReplicatedStorage:WaitForChild("Remotes"):WaitForChild("SetLanguage"):FireServer(lang)
end

function Lang.Toggle()
	Lang.Set(Lang.Current() == "fr" and "en" or "fr")
end

local last = Lang.Current()
player:GetAttributeChangedSignal("Lang"):Connect(function()
	local now = Lang.Current()
	if now == last then
		return
	end
	last = now
	for label, b in bound do
		if label.Parent then
			render(label, b)
		end
	end
	changed:Fire(now)
end)

return Lang
