--!nonstrict
-- Traductions français / anglais.
-- Le serveur n'envoie que des clés (+ arguments) ; chaque client affiche sa langue.
--
-- Arguments spéciaux (commencent par @, traduits côté client) :
--   @n:Id          nom du nugget
--   @nf:Id|Mut     nom du nugget avec sa mutation
--   @r:Rarity      nom de la rareté
--   @m:Mutation    nom de la mutation
--   @e:EventId     nom de l'événement      @ed:EventId  description
--   @pass:Key      nom du Game Pass        @passd:Key   description
--   @prod:Key      nom du produit          @prodd:Key   description

local Config = require(script.Parent.Config)

local Locale = {}

Locale.Languages = { "fr", "en" }
Locale.LanguageNames = { fr = "Français", en = "English" }

local Strings = {
	fr = {
		-- Interface
		["ui.rebirthBtn"] = "♻️ Rebirth",
		["ui.shopBtn"] = "🛒 Boutique",
		["ui.langBtn"] = "🌐 Français",
		["ui.rebirthTitle"] = "♻️ REBIRTH",
		["ui.rebirthLevel"] = "Rebirth actuel : {1}  →  {2}",
		["ui.rebirthCost"] = "{1} Coût : {2}",
		["ui.rebirthReq"] = "{1} {2} × {3} ou mieux ({4}/{5})",
		["ui.rebirthReward"] = "🎁 Revenus +{1}%  •  {2} emplacements",
		["ui.rebirthWarn"] = "⚠️ Ton argent et tes nuggets seront remis à zéro.",
		["ui.rebirthGo"] = "REBIRTH !",
		["ui.shopTitle"] = "🛒 BOUTIQUE",
		["ui.owned"] = "✅ Possédé",
		["ui.notConfigured"] = "Produit pas encore configuré (Id = 0 dans Config).",
		["ui.multChip"] = "⭐ Rebirth {1}  •  ×{2}",
		["ui.carrying"] = "🏃 Tu portes : {1} — fonce à ta base !",
		["ui.locked"] = "🔒 Base verrouillée {1}",
		["ui.boost"] = "⚡ Boost ×2  {1}",
		["ui.eventStart"] = "🎉 Événement : {1} !",
		["ui.gifted"] = "Offert par {1} !",
		["ui.langChanged"] = "🌐 Langue : Français",
		["ui.income"] = "+{1}/s",

		-- Monde
		["world.fryer"] = "🍳 LA FRITEUSE",
		["world.deposit"] = "📦 DÉPÔT DES VOLS",
		["plot.free"] = "BASE LIBRE",
		["plot.owner"] = "Base de {1}",
		["plot.sub"] = "⭐ Rebirth {1}  •  {2} emplacements",
		["lock.ready"] = "🔒 VERROUILLER",
		["lock.locked"] = "🔒 VERROUILLÉ {1}",
		["lock.cooldown"] = "⏳ RECHARGE {1}",
		["prompt.buy"] = "Acheter {1}",
		["prompt.steal"] = "Voler",
		["prompt.sell"] = "Vendre {1}",
		["prompt.lock"] = "Verrouiller",
		["prompt.myBase"] = "Ma base",
		["tool.bat"] = "Batte",
		["tool.batTip"] = "Frappe un voleur pour récupérer le nugget",

		-- Notifications
		["n.welcome"] = "Bienvenue dans Steal a Nugget ! Achète des nuggets sur le tapis 🍗",
		["n.baseFull"] = "Ta base est pleine ! Vends un nugget (touche F) ou fais un Rebirth.",
		["n.noCash"] = "Pas assez d'argent : il te faut {1}",
		["n.bought"] = "Acheté : {1} !",
		["n.boughtAll"] = "🔥 {1} a acheté : {2} ({3}) !",
		["n.incoming"] = "✨ {1} ({2}) arrive sur le tapis !",
		["n.sold"] = "Vendu : {1} pour {2}",
		["n.alreadyLocked"] = "Ta base est déjà verrouillée.",
		["n.lockCooldown"] = "Verrou en recharge : {1}",
		["n.lockOn"] = "🔒 Base verrouillée pour {1} s !",
		["n.lockOff"] = "🔓 Ton verrou est terminé !",
		["n.returned"] = "✅ {1} est revenu dans ta base !",
		["n.hitDrop"] = "💥 On t'a frappé : tu as lâché le nugget !",
		["n.lostCarry"] = "Tu as perdu le nugget volé.",
		["n.alreadyCarrying"] = "Tu portes déjà un nugget !",
		["n.targetLocked"] = "🔒 Cette base est verrouillée !",
		["n.protected"] = "🛡️ Ce nugget vient d'être volé, il est protégé quelques secondes.",
		["n.carryGo"] = "🏃 Ramène {1} dans ta base !",
		["n.beingStolen"] = "⚠️ {1} vole ton {2} ! Frappe-le avec ta batte !",
		["n.stealOk"] = "💰 Vol réussi : {1} !",
		["n.stolenFrom"] = "😭 {1} a réussi à voler ton {2}.",
		["n.baseFullCarry"] = "Ta base est pleine ! Vends un nugget (touche F) pour faire de la place.",
		["n.hitOk"] = "💥 Bien joué ! Le voleur a lâché le nugget.",
		["n.rebirthAll"] = "⭐ {1} a atteint le Rebirth {2} !",
		["n.boostOn"] = "⚡ Boost ×2 activé pour 15 minutes !",
		["n.passThanks"] = "Merci ! {1} activé.",
		["n.clubOn"] = "⭐ Bienvenue dans le Nugget Club ! Revenus ×1,5 et +2 emplacements.",
		["n.admin"] = "📢 {1}",
		["n.globalMult"] = "🔥 BONUS GLOBAL : revenus ×{1} pour tout le monde !",
		["n.adminUpdate"] = "🔧 Ton compte a été mis à jour par l'équipe.",
		["ui.clubName"] = "⭐ Nugget Club",
		["ui.clubDesc"] = "Abonnement : revenus ×1,5, +2 emplacements, badge CLUB",
		["ui.clubBuy"] = "{1}",
		["ui.clubChip"] = "⭐ CLUB",
		["ui.clubActive"] = "✅ Abonné",

		-- Rebirth
		["r.notLoaded"] = "Données non chargées.",
		["r.carrying"] = "Pose d'abord le nugget que tu portes.",
		["r.cost"] = "Il te faut {1}.",
		["r.req"] = "Il te faut {1} nugget(s) {2} ou mieux dans ta base.",
		["r.ok"] = "Rebirth {1} ! Revenus +{2}%",

		["kick.full"] = "Serveur plein, réessaie !",
	},

	en = {
		["ui.rebirthBtn"] = "♻️ Rebirth",
		["ui.shopBtn"] = "🛒 Shop",
		["ui.langBtn"] = "🌐 English",
		["ui.rebirthTitle"] = "♻️ REBIRTH",
		["ui.rebirthLevel"] = "Current rebirth: {1}  →  {2}",
		["ui.rebirthCost"] = "{1} Cost: {2}",
		["ui.rebirthReq"] = "{1} {2} × {3} or better ({4}/{5})",
		["ui.rebirthReward"] = "🎁 Income +{1}%  •  {2} slots",
		["ui.rebirthWarn"] = "⚠️ Your cash and nuggets will be reset.",
		["ui.rebirthGo"] = "REBIRTH!",
		["ui.shopTitle"] = "🛒 SHOP",
		["ui.owned"] = "✅ Owned",
		["ui.notConfigured"] = "Product not set up yet (Id = 0 in Config).",
		["ui.multChip"] = "⭐ Rebirth {1}  •  ×{2}",
		["ui.carrying"] = "🏃 Carrying: {1} — run to your base!",
		["ui.locked"] = "🔒 Base locked {1}",
		["ui.boost"] = "⚡ ×2 Boost  {1}",
		["ui.eventStart"] = "🎉 Event: {1}!",
		["ui.gifted"] = "Gifted by {1}!",
		["ui.langChanged"] = "🌐 Language: English",
		["ui.income"] = "+{1}/s",

		["world.fryer"] = "🍳 THE FRYER",
		["world.deposit"] = "📦 STOLEN DROP-OFF",
		["plot.free"] = "FREE BASE",
		["plot.owner"] = "{1}'s Base",
		["plot.sub"] = "⭐ Rebirth {1}  •  {2} slots",
		["lock.ready"] = "🔒 LOCK BASE",
		["lock.locked"] = "🔒 LOCKED {1}",
		["lock.cooldown"] = "⏳ COOLDOWN {1}",
		["prompt.buy"] = "Buy {1}",
		["prompt.steal"] = "Steal",
		["prompt.sell"] = "Sell {1}",
		["prompt.lock"] = "Lock",
		["prompt.myBase"] = "My base",
		["tool.bat"] = "Bat",
		["tool.batTip"] = "Hit a thief to get the nugget back",

		["n.welcome"] = "Welcome to Steal a Nugget! Buy nuggets on the conveyor 🍗",
		["n.baseFull"] = "Your base is full! Sell a nugget (F key) or Rebirth.",
		["n.noCash"] = "Not enough cash: you need {1}",
		["n.bought"] = "Bought: {1}!",
		["n.boughtAll"] = "🔥 {1} bought: {2} ({3})!",
		["n.incoming"] = "✨ {1} ({2}) is coming down the conveyor!",
		["n.sold"] = "Sold: {1} for {2}",
		["n.alreadyLocked"] = "Your base is already locked.",
		["n.lockCooldown"] = "Lock on cooldown: {1}",
		["n.lockOn"] = "🔒 Base locked for {1}s!",
		["n.lockOff"] = "🔓 Your lock has ended!",
		["n.returned"] = "✅ {1} is back in your base!",
		["n.hitDrop"] = "💥 You got hit and dropped the nugget!",
		["n.lostCarry"] = "You lost the stolen nugget.",
		["n.alreadyCarrying"] = "You're already carrying a nugget!",
		["n.targetLocked"] = "🔒 This base is locked!",
		["n.protected"] = "🛡️ This nugget was just stolen, it's protected for a few seconds.",
		["n.carryGo"] = "🏃 Bring the {1} back to your base!",
		["n.beingStolen"] = "⚠️ {1} is stealing your {2}! Hit them with your bat!",
		["n.stealOk"] = "💰 Steal successful: {1}!",
		["n.stolenFrom"] = "😭 {1} stole your {2}.",
		["n.baseFullCarry"] = "Your base is full! Sell a nugget (F key) to make room.",
		["n.hitOk"] = "💥 Nice! The thief dropped the nugget.",
		["n.rebirthAll"] = "⭐ {1} reached Rebirth {2}!",
		["n.boostOn"] = "⚡ ×2 Boost active for 15 minutes!",
		["n.passThanks"] = "Thanks! {1} activated.",
		["n.clubOn"] = "⭐ Welcome to the Nugget Club! ×1.5 income and +2 slots.",
		["n.admin"] = "📢 {1}",
		["n.globalMult"] = "🔥 GLOBAL BONUS: ×{1} income for everyone!",
		["n.adminUpdate"] = "🔧 Your account was updated by the team.",
		["ui.clubName"] = "⭐ Nugget Club",
		["ui.clubDesc"] = "Subscription: ×1.5 income, +2 slots, CLUB badge",
		["ui.clubBuy"] = "{1}",
		["ui.clubChip"] = "⭐ CLUB",
		["ui.clubActive"] = "✅ Subscribed",

		["r.notLoaded"] = "Data not loaded.",
		["r.carrying"] = "Drop the nugget you're carrying first.",
		["r.cost"] = "You need {1}.",
		["r.req"] = "You need {1} {2} nugget(s) or better in your base.",
		["r.ok"] = "Rebirth {1}! Income +{2}%",

		["kick.full"] = "Server full, try again!",
	},
}

local function pick(lang, frValue, enValue)
	if lang == "fr" then
		return frValue
	end
	return enValue or frValue
end

local function findByKey(list, key)
	for _, item in list do
		if item.Key == key then
			return item
		end
	end
	return nil
end

local dynamic = {
	n = function(lang, id)
		local n = Config.NuggetById[id]
		return n and pick(lang, n.Name, n.NameEn) or id
	end,
	m = function(lang, id)
		local m = Config.MutationById[id]
		return m and pick(lang, m.Name, m.NameEn) or ""
	end,
	nf = function(lang, value)
		local id, mut = string.match(value, "^([^|]+)|?(.*)$")
		local n = Config.NuggetById[id]
		local name = n and pick(lang, n.Name, n.NameEn) or tostring(id)
		local m = Config.MutationById[mut ~= "" and mut or "None"]
		if not m or m.Id == "None" then
			return name
		end
		if lang == "fr" then
			return name .. " " .. m.Name -- « Nugget Roi ✨ Doré »
		end
		return (m.NameEn or m.Name) .. " " .. name -- « ✨ Golden King Nugget »
	end,
	r = function(lang, id)
		local r = Config.RarityById[id]
		return r and pick(lang, r.Name, r.NameEn) or id
	end,
	e = function(lang, id)
		local e = Config.EventById[id]
		return e and pick(lang, e.Name, e.NameEn) or id
	end,
	ed = function(lang, id)
		local e = Config.EventById[id]
		return e and pick(lang, e.Description, e.DescriptionEn) or ""
	end,
	pass = function(lang, key)
		local p = findByKey(Config.GamePasses, key)
		return p and pick(lang, p.Name, p.NameEn) or key
	end,
	passd = function(lang, key)
		local p = findByKey(Config.GamePasses, key)
		return p and pick(lang, p.Description, p.DescriptionEn) or ""
	end,
	prod = function(lang, key)
		local p = findByKey(Config.Products, key)
		return p and pick(lang, p.Name, p.NameEn) or key
	end,
	prodd = function(lang, key)
		local p = findByKey(Config.Products, key)
		return p and pick(lang, p.Description, p.DescriptionEn) or ""
	end,
}

function Locale.Normalize(lang)
	return lang == "fr" and "fr" or "en"
end

-- Langue par défaut d'après les réglages Roblox du joueur ("fr-fr", "fr-ca"...)
function Locale.FromLocaleId(localeId)
	if typeof(localeId) == "string" and string.sub(string.lower(localeId), 1, 2) == "fr" then
		return "fr"
	end
	return "en"
end

function Locale.Get(lang, key, args)
	lang = Locale.Normalize(lang)
	if typeof(key) ~= "string" then
		return ""
	end
	local kind, rest = string.match(key, "^(%a+):(.+)$")
	if kind and dynamic[kind] then
		return dynamic[kind](lang, rest)
	end
	local s = Strings[lang][key] or Strings.en[key] or key
	if args then
		s = string.gsub(s, "{(%d+)}", function(i)
			local v = args[tonumber(i)]
			if v == nil then
				return ""
			end
			if typeof(v) == "string" and string.sub(v, 1, 1) == "@" then
				return Locale.Get(lang, string.sub(v, 2))
			end
			return tostring(v)
		end)
	end
	return s
end

-- Les attributs Roblox ne stockent pas de tables : on joint par tabulation.
local SEP = "\t"

function Locale.EncodeArgs(args)
	if not args or #args == 0 then
		return ""
	end
	local parts = {}
	for i, v in args do
		parts[i] = tostring(v)
	end
	return table.concat(parts, SEP)
end

function Locale.DecodeArgs(s)
	if typeof(s) ~= "string" or s == "" then
		return nil
	end
	return string.split(s, SEP)
end

-- Marque un TextLabel pour qu'il soit traduit côté client.
-- Le texte par défaut (anglais) s'affiche en attendant.
function Locale.Tag(label, key, args)
	label:SetAttribute("LocKey", key)
	label:SetAttribute("LocArgs", Locale.EncodeArgs(args))
	label.Text = Locale.Get("en", key, args)
end

-- Marque un ProximityPrompt (texte d'action + nom de l'objet).
function Locale.TagPrompt(prompt, actionKey, actionArgs, objectKey)
	prompt:SetAttribute("LocAction", actionKey)
	prompt:SetAttribute("LocActionArgs", Locale.EncodeArgs(actionArgs))
	prompt.ActionText = Locale.Get("en", actionKey, actionArgs)
	if objectKey then
		prompt:SetAttribute("LocObject", objectKey)
		prompt.ObjectText = Locale.Get("en", objectKey)
	end
end

return Locale
