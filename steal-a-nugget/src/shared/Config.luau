--!nonstrict
-- Steal a Nugget : configuration centrale du jeu.
-- Tous les chiffres d'équilibrage sont ici : modifie ce fichier, pas le code.

local Config = {}

Config.DataStoreName = "StealANugget_v1"
Config.StartingCash = 50

-- En Studio uniquement : argent de départ supplémentaire pour tester vite (0 = désactivé).
Config.Debug = {
	StudioBonusCash = 0,
}

-- Abonnement Roblox « Nugget Club » (Creator Hub > ton expérience > Monétisation > Abonnements).
-- Colle ici l'ID de l'abonnement (ex. "EXP-1234567890123456789"). "" = abonnement désactivé.
Config.Subscription = {
	Id = "",
	PriceText = "4,99 €/mois",
	PriceTextEn = "$4.99/month",
	IncomeMult = 1.5, -- revenus ×1,5
	ExtraSlots = 2, -- +2 emplacements
}

-- Données lues par l'application web d'administration (admin/).
Config.AdminDataStore = "StealANugget_Admin"
Config.AdminTopic = "NuggetAdmin"

-- Musique officielle (marketing/audio/steal-a-nugget-theme.ogg) : importe-la dans
-- Creator Hub > Audio, puis colle son ID ici. 0 = pas de musique.
Config.Audio = {
	MusicId = 0,
	MusicVolume = 0.35,
	SfxVolume = 0.8, -- volume général des bruitages

	-- Bruitages (marketing/audio/sfx/<nom>.wav) : importe chaque fichier dans Creator Hub > Audio
	-- et colle son ID. Un bruitage à 0 est simplement muet (le jeu fonctionne quand même).
	Sfx = {
		pop = { Id = 0, Volume = 0.35 }, -- clic sur un bouton
		pophi = { Id = 0, Volume = 0.5 }, -- notification d'info
		tick = { Id = 0, Volume = 0.5 }, -- erreur (pas assez d'argent, base pleine...)
		ding = { Id = 0, Volume = 0.55 }, -- succès
		coin = { Id = 0, Volume = 0.6 }, -- achat d'un nugget
		cash = { Id = 0, Volume = 0.7 }, -- achat Légendaire+ ou vol réussi
		coins = { Id = 0, Volume = 0.6 }, -- revente
		sparkle = { Id = 0, Volume = 0.6 }, -- rebirth, achat rare d'un autre joueur, Game Pass
		shimmer = { Id = 0, Volume = 0.6 }, -- nugget rare qui arrive sur le tapis, boost
		boom = { Id = 0, Volume = 0.7 }, -- début d'un événement
		whoosh = { Id = 0, Volume = 0.6 }, -- coup de batte (son 3D)
		bonk = { Id = 0, Volume = 0.9 }, -- batte qui touche un voleur (son 3D)
		boing = { Id = 0, Volume = 0.55 }, -- frappé, verrou terminé, nugget volé
		swoosh = { Id = 0, Volume = 0.5 }, -- tu pars avec un nugget volé
		glitch = { Id = 0, Volume = 0.6 }, -- alerte : on vole ton nugget !
		slam = { Id = 0, Volume = 0.7 }, -- base verrouillée
	},
}

--------------------------------------------------------------------------------
-- Base, vol et verrou
--------------------------------------------------------------------------------
Config.Base = {
	StartSlots = 8,
	MaxSlots = 20,
	VIPExtraSlots = 2,
	LockDuration = 60, -- secondes
	LockDurationPlus = 90, -- avec le Game Pass Verrou+
	LockCooldown = 30, -- après la fin du verrou
	WalkSpeed = 16,
	CarrySpeedMult = 0.7, -- -30 % de vitesse en portant un nugget
	StealHold = 1.5, -- secondes de maintien pour voler
	StealProtect = 15, -- un nugget volé ne peut pas être revolé pendant 15 s
	SellRatio = 0.5, -- revente à 50 % du prix
	BatRange = 9,
	BatCooldown = 0.8,
}

--------------------------------------------------------------------------------
-- Tapis roulant
--------------------------------------------------------------------------------
Config.Conveyor = {
	SpawnInterval = 2.5, -- un nugget toutes les 2,5 s
	TravelTime = 26, -- temps pour traverser le tapis
	AnnounceFromOrder = 5, -- annonce serveur à partir de Légendaire
}

--------------------------------------------------------------------------------
-- Raretés
--------------------------------------------------------------------------------
Config.Rarities = {
	{ Id = "Common", Name = "Commun", NameEn = "Common", Order = 1, Weight = 55, Scale = 1.0, Color = Color3.fromRGB(200, 200, 210) },
	{ Id = "Uncommon", Name = "Peu commun", NameEn = "Uncommon", Order = 2, Weight = 25, Scale = 1.1, Color = Color3.fromRGB(85, 220, 110) },
	{ Id = "Rare", Name = "Rare", NameEn = "Rare", Order = 3, Weight = 12, Scale = 1.2, Color = Color3.fromRGB(70, 160, 255) },
	{ Id = "Epic", Name = "Épique", NameEn = "Epic", Order = 4, Weight = 5, Scale = 1.3, Color = Color3.fromRGB(180, 90, 255) },
	{ Id = "Legendary", Name = "Légendaire", NameEn = "Legendary", Order = 5, Weight = 2.2, Scale = 1.45, Color = Color3.fromRGB(255, 200, 40) },
	{ Id = "Mythic", Name = "Mythique", NameEn = "Mythic", Order = 6, Weight = 0.7, Scale = 1.6, Color = Color3.fromRGB(255, 60, 70) },
	{ Id = "Secret", Name = "Secret", NameEn = "Secret", Order = 7, Weight = 0.1, Scale = 1.8, Color = Color3.fromRGB(255, 255, 255), Rainbow = true },
}

--------------------------------------------------------------------------------
-- Les 28 nuggets
-- Look : apparence procédurale (Face, Tint, SkinMaterial, Accessories...).
-- Pour un modèle 3D perso : mets un Model nommé comme l'Id dans
-- ReplicatedStorage.NuggetModels (voir README).
--------------------------------------------------------------------------------
local C = Color3.fromRGB
local M = Enum.Material

Config.Nuggets = {
	-- Commun
	{ Id = "Nature", Name = "Nugget Nature", NameEn = "Plain Nugget", Rarity = "Common", Price = 10, Income = 1, Look = { Face = "Happy" } },
	{ Id = "Mini", Name = "Mini Nugget", NameEn = "Mini Nugget", Rarity = "Common", Price = 25, Income = 2, Look = { Face = "Happy", Scale = 0.75 } },
	{ Id = "Sleepy", Name = "Nugget Endormi", NameEn = "Sleepy Nugget", Rarity = "Common", Price = 50, Income = 3, Look = { Face = "Sleepy", Accessories = { "Nightcap" } } },
	{ Id = "Crispy", Name = "Nugget Croustillant", NameEn = "Crispy Nugget", Rarity = "Common", Price = 100, Income = 5, Look = { Face = "Happy", Tint = C(196, 122, 40), Accessories = { "Crumbs" } } },

	-- Peu commun
	{ Id = "Spicy", Name = "Nugget Épicé", NameEn = "Spicy Nugget", Rarity = "Uncommon", Price = 250, Income = 8, Look = { Face = "Angry", Tint = C(225, 85, 40), Accessories = { "Steam" } } },
	{ Id = "Sporty", Name = "Nugget Sportif", NameEn = "Sporty Nugget", Rarity = "Uncommon", Price = 400, Income = 13, Look = { Face = "Happy", Accessories = { "Headband" }, AccessoryColor = C(230, 40, 50) } },
	{ Id = "Cheese", Name = "Nugget Fromage", NameEn = "Cheesy Nugget", Rarity = "Uncommon", Price = 650, Income = 20, Look = { Face = "Happy", Accessories = { "Cheese" } } },
	{ Id = "Shades", Name = "Nugget Lunettes", NameEn = "Shades Nugget", Rarity = "Uncommon", Price = 1000, Income = 30, Look = { Face = "Cool", Accessories = { "Sunglasses" } } },

	-- Rare
	{ Id = "Ninja", Name = "Nugget Ninja", NameEn = "Ninja Nugget", Rarity = "Rare", Price = 2500, Income = 60, Look = { Face = "Angry", Accessories = { "NinjaBand" } } },
	{ Id = "Pirate", Name = "Nugget Pirate", NameEn = "Pirate Nugget", Rarity = "Rare", Price = 4000, Income = 90, Look = { Face = "Happy", Accessories = { "Bandana", "Eyepatch" } } },
	{ Id = "DJ", Name = "Nugget DJ", NameEn = "DJ Nugget", Rarity = "Rare", Price = 6500, Income = 140, Look = { Face = "Cool", Accessories = { "Headphones", "Sunglasses" }, AccessoryColor = C(255, 60, 200) } },
	{ Id = "Knight", Name = "Nugget Chevalier", NameEn = "Knight Nugget", Rarity = "Rare", Price = 10000, Income = 200, Look = { Face = "Angry", Accessories = { "KnightHelmet" } } },

	-- Épique
	{ Id = "Wizard", Name = "Nugget Sorcier", NameEn = "Wizard Nugget", Rarity = "Epic", Price = 25000, Income = 400, Look = { Face = "Happy", Accessories = { "WizardHat" } } },
	{ Id = "Astronaut", Name = "Nugget Astronaute", NameEn = "Astronaut Nugget", Rarity = "Epic", Price = 45000, Income = 700, Look = { Face = "Happy", Accessories = { "SpaceHelmet" } } },
	{ Id = "Vampire", Name = "Nugget Vampire", NameEn = "Vampire Nugget", Rarity = "Epic", Price = 70000, Income = 1100, Look = { Face = "Angry", Tint = C(235, 205, 170), Accessories = { "Cape", "Fangs" }, AccessoryColor = C(140, 10, 30) } },
	{ Id = "Robot", Name = "Nugget Robot", NameEn = "Robot Nugget", Rarity = "Epic", Price = 100000, Income = 1500, Look = { Face = "Robot", Tint = C(165, 170, 182), SkinMaterial = M.Metal, Reflectance = 0.2, Accessories = { "Antenna" } } },

	-- Légendaire
	{ Id = "King", Name = "Nugget Roi", NameEn = "King Nugget", Rarity = "Legendary", Price = 250000, Income = 3000, Look = { Face = "Happy", Accessories = { "Crown", "Cape" }, AccessoryColor = C(200, 20, 40) } },
	{ Id = "Dragon", Name = "Nugget Dragon", NameEn = "Dragon Nugget", Rarity = "Legendary", Price = 450000, Income = 5000, Look = { Face = "Angry", Tint = C(120, 190, 80), Accessories = { "Horns", "Wings", "Flame" }, AccessoryColor = C(200, 40, 30) } },
	{ Id = "Ghost", Name = "Nugget Fantôme", NameEn = "Ghost Nugget", Rarity = "Legendary", Price = 700000, Income = 7500, Look = { Face = "Happy", Tint = C(220, 235, 255), SkinTransparency = 0.45, SkinMaterial = M.SmoothPlastic } },
	{ Id = "Titan", Name = "Nugget Titan", NameEn = "Titan Nugget", Rarity = "Legendary", Price = 1000000, Income = 10000, Look = { Face = "Angry", Scale = 1.3, Tint = C(170, 100, 35), Accessories = { "Horns" }, AccessoryColor = C(60, 50, 50) } },

	-- Mythique
	{ Id = "Cosmic", Name = "Nugget Cosmique", NameEn = "Cosmic Nugget", Rarity = "Mythic", Price = 2500000, Income = 25000, Look = { Face = "Happy", Tint = C(120, 70, 255), SkinMaterial = M.ForceField, Accessories = { "AuraStars" } } },
	{ Id = "Phoenix", Name = "Nugget Phénix", NameEn = "Phoenix Nugget", Rarity = "Mythic", Price = 5000000, Income = 45000, Look = { Face = "Angry", Tint = C(255, 120, 30), Accessories = { "Wings", "Flame" }, AccessoryColor = C(255, 170, 30) } },
	{ Id = "Diamond", Name = "Nugget Diamant", NameEn = "Diamond Nugget", Rarity = "Mythic", Price = 7500000, Income = 60000, Look = { Face = "Happy", Tint = C(150, 235, 255), SkinMaterial = M.Glass, Reflectance = 0.35, SkinTransparency = 0.15 } },
	{ Id = "Emperor", Name = "Nugget Empereur", NameEn = "Emperor Nugget", Rarity = "Mythic", Price = 10000000, Income = 80000, Look = { Face = "Cool", Accessories = { "Crown", "Cape", "AuraStars" }, AccessoryColor = C(110, 30, 170) } },

	-- Secret
	{ Id = "BlackHole", Name = "Nugget Trou Noir", NameEn = "Black Hole Nugget", Rarity = "Secret", Price = 50000000, Income = 300000, Look = { Face = "Robot", Tint = C(18, 16, 24), SkinMaterial = M.SmoothPlastic, Reflectance = 0.3, Accessories = { "BlackHole" } } },
	{ Id = "Glitch", Name = "Nugget Glitch", NameEn = "Glitch Nugget", Rarity = "Secret", Price = 120000000, Income = 600000, Look = { Face = "Robot", Tint = C(190, 0, 255), SkinMaterial = M.Neon, Glitch = true } },
	{ Id = "Original", Name = "Nugget Originel", NameEn = "Original Nugget", Rarity = "Secret", Price = 250000000, Income = 1200000, Look = { Face = "Happy", Tint = C(255, 215, 120), Accessories = { "Halo", "AuraStars" } } },
	{ Id = "Supreme", Name = "Nugget Suprême", NameEn = "Supreme Nugget", Rarity = "Secret", Price = 500000000, Income = 2000000, Look = { Face = "Cool", Scale = 1.25, Accessories = { "Crown", "Halo", "Cape", "Wings", "AuraStars" }, AccessoryColor = C(255, 215, 60) } },
}

--------------------------------------------------------------------------------
-- Mutations (sauces). Une seule par nugget, multiplie prix ET revenu.
--------------------------------------------------------------------------------
Config.Mutations = {
	{ Id = "None", Name = "", NameEn = "", Weight = 84.98, Mult = 1, Color = C(255, 255, 255) },
	{ Id = "Ketchup", Name = "🍅 Ketchup", NameEn = "🍅 Ketchup", Weight = 8, Mult = 1.5, Color = C(235, 50, 50) },
	{ Id = "Mayo", Name = "🥚 Mayo", NameEn = "🥚 Mayo", Weight = 4, Mult = 2, Color = C(255, 245, 215) },
	{ Id = "BBQ", Name = "🔥 Barbecue", NameEn = "🔥 BBQ", Weight = 2, Mult = 3, Color = C(200, 100, 40) },
	{ Id = "Gold", Name = "✨ Doré", NameEn = "✨ Golden", Weight = 0.8, Mult = 5, Color = C(255, 205, 50) },
	{ Id = "Rainbow", Name = "🌈 Arc-en-ciel", NameEn = "🌈 Rainbow", Weight = 0.2, Mult = 10, Color = C(255, 120, 220) },
	{ Id = "Glitch", Name = "👾 Glitch", NameEn = "👾 Glitch", Weight = 0.02, Mult = 25, Color = C(170, 60, 255) },
	-- Mutation saisonnière : active seulement si Config.Seasonal.Frost = true
	{ Id = "Frost", Name = "❄️ Givré", NameEn = "❄️ Frosty", Weight = 1, Mult = 4, Color = C(160, 225, 255), Seasonal = "Frost" },
}

Config.Seasonal = {
	Frost = true, -- Noël ! Passe à false après l'événement.
}

--------------------------------------------------------------------------------
-- Rebirths (bonus cumulés)
--------------------------------------------------------------------------------
Config.Rebirths = {
	{ Cost = 1e6, Rarity = "Legendary", Count = 1, TotalBonus = 0.5, Slots = 10 },
	{ Cost = 1e7, Rarity = "Legendary", Count = 2, TotalBonus = 1.0, Slots = 12 },
	{ Cost = 7.5e7, Rarity = "Mythic", Count = 1, TotalBonus = 2.0, Slots = 14 },
	{ Cost = 4e8, Rarity = "Mythic", Count = 2, TotalBonus = 3.5, Slots = 16 },
	{ Cost = 2e9, Rarity = "Secret", Count = 1, TotalBonus = 5.0, Slots = 18 },
}

--------------------------------------------------------------------------------
-- Événements serveur
--------------------------------------------------------------------------------
Config.EventInterval = { Min = 15 * 60, Max = 30 * 60 }
Config.HourlyEvent = "GoldenMidnight"

Config.Events = {
	{ Id = "FryRain", Name = "🍟 Pluie de Frites", Description = "Chances de rareté ×2 !", NameEn = "🍟 Fry Rain", DescriptionEn = "Rarity luck ×2!", Duration = 120, Luck = 2, Random = true, Color = C(255, 170, 40) },
	{ Id = "FryerFrenzy", Name = "🔥 Friteuse en Folie", Description = "Mutations ×3 !", NameEn = "🔥 Fryer Frenzy", DescriptionEn = "Mutations ×3!", Duration = 180, MutationMult = 3, Random = true, Color = C(255, 80, 40) },
	{ Id = "RoyalNugget", Name = "👑 Nugget Royal", Description = "Un Légendaire garanti arrive sur le tapis !", NameEn = "👑 Royal Nugget", DescriptionEn = "A guaranteed Legendary is coming down the conveyor!", Duration = 15, SpawnRarity = "Legendary", Random = true, Color = C(255, 210, 60) },
	{ Id = "GoldenMidnight", Name = "🌙 Minuit Doré", Description = "10 % de chance de mutation Dorée !", NameEn = "🌙 Golden Midnight", DescriptionEn = "10% chance of Golden mutation!", Duration = 60, ForceMutation = { Id = "Gold", Chance = 0.10 }, Color = C(255, 200, 80) },
}

--------------------------------------------------------------------------------
-- Monétisation : remplace les Id = 0 par tes vrais identifiants Roblox.
--------------------------------------------------------------------------------
Config.GamePasses = {
	{ Key = "DoubleCash", Id = 0, Name = "×2 Argent", Description = "Revenus doublés pour toujours", NameEn = "×2 Cash", DescriptionEn = "Double income forever", Price = 199, Attribute = "HasDoubleCash", Icon = "💰" },
	{ Key = "VIP", Id = 0, Name = "VIP", Description = "+2 emplacements et tag doré", NameEn = "VIP", DescriptionEn = "+2 slots and golden tag", Price = 299, Attribute = "HasVIP", Icon = "👑" },
	{ Key = "LockPlus", Id = 0, Name = "Verrou+", Description = "Verrou de 90 s au lieu de 60 s", NameEn = "Lock+", DescriptionEn = "90s lock instead of 60s", Price = 149, Attribute = "HasLockPlus", Icon = "🔒" },
}

Config.Products = {
	{ Key = "Boost", Id = 0, Name = "Boost ×2 (15 min)", Description = "Revenus ×2 pendant 15 minutes", NameEn = "×2 Boost (15 min)", DescriptionEn = "×2 income for 15 minutes", Price = 49, Icon = "⚡" },
	{ Key = "FryRain", Id = 0, Name = "Pluie de Frites", Description = "Chances ×2 pour tout le serveur", NameEn = "Fry Rain", DescriptionEn = "×2 luck for the whole server", Price = 99, Icon = "🍟" },
}

--------------------------------------------------------------------------------
-- Index et fonctions utilitaires (ne pas modifier)
--------------------------------------------------------------------------------
Config.RarityById = {}
for _, r in Config.Rarities do
	Config.RarityById[r.Id] = r
end

Config.NuggetById = {}
Config.NuggetsByRarity = {}
for _, n in Config.Nuggets do
	Config.NuggetById[n.Id] = n
	Config.NuggetsByRarity[n.Rarity] = Config.NuggetsByRarity[n.Rarity] or {}
	table.insert(Config.NuggetsByRarity[n.Rarity], n)
end

Config.MutationById = {}
for _, m in Config.Mutations do
	Config.MutationById[m.Id] = m
end

Config.EventById = {}
for _, e in Config.Events do
	Config.EventById[e.Id] = e
end

function Config.GetMultiplier(mutationId: string?): number
	local m = Config.MutationById[mutationId or "None"]
	return m and m.Mult or 1
end

function Config.GetPrice(nuggetId: string, mutationId: string?): number
	return Config.NuggetById[nuggetId].Price * Config.GetMultiplier(mutationId)
end

function Config.GetIncome(nuggetId: string, mutationId: string?): number
	return Config.NuggetById[nuggetId].Income * Config.GetMultiplier(mutationId)
end

function Config.RarityOrder(rarityId: string): number
	local r = Config.RarityById[rarityId]
	return r and r.Order or 0
end

-- Infos du rebirth numéro `level` (1 = premier rebirth).
function Config.GetRebirth(level: number)
	local list = Config.Rebirths
	if level <= #list then
		return list[level]
	end
	local last = list[#list]
	local extra = level - #list
	return {
		Cost = last.Cost * 5 ^ extra,
		Rarity = "Secret",
		Count = last.Count + extra,
		TotalBonus = last.TotalBonus + 2 * extra,
		Slots = math.min(last.Slots + 2 * extra, Config.Base.MaxSlots),
	}
end

function Config.GetRebirthBonus(rebirths: number): number
	if rebirths <= 0 then
		return 0
	end
	return Config.GetRebirth(rebirths).TotalBonus
end

function Config.GetSlots(rebirths: number): number
	if rebirths <= 0 then
		return Config.Base.StartSlots
	end
	return math.min(Config.GetRebirth(rebirths).Slots, Config.Base.MaxSlots)
end

return Config
