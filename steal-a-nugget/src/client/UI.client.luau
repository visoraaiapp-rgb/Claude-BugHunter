--!nonstrict
-- Interface premium : argent animé, revenus, Rebirth, Boutique, notifications,
-- bannière d'événement, indicateur de vol.

local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local SoundService = game:GetService("SoundService")
local TweenService = game:GetService("TweenService")
local Workspace = game:GetService("Workspace")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local Config = require(Shared:WaitForChild("Config"))
local Util = require(Shared:WaitForChild("Util"))
local Remotes = ReplicatedStorage:WaitForChild("Remotes")
local Lang = require(script.Parent:WaitForChild("Lang"))
local Sfx = require(script.Parent:WaitForChild("Sfx"))

local player = Players.LocalPlayer
local FONT = Enum.Font.FredokaOne
local WHITE = Color3.new(1, 1, 1)

--------------------------------------------------------------------------------
-- Helpers
--------------------------------------------------------------------------------
local function new(className, props, children)
	local inst = Instance.new(className)
	for k, v in props or {} do
		if k ~= "Parent" then
			inst[k] = v
		end
	end
	for _, child in children or {} do
		child.Parent = inst
	end
	if props and props.Parent then
		inst.Parent = props.Parent
	end
	return inst
end

local function corner(r)
	return new("UICorner", { CornerRadius = UDim.new(0, r or 14) })
end

local function stroke(color, thickness, transparency)
	return new("UIStroke", {
		Color = color or WHITE,
		Thickness = thickness or 2,
		Transparency = transparency or 0,
		ApplyStrokeMode = Enum.ApplyStrokeMode.Border,
	})
end

local function textStroke(thickness)
	return new("UIStroke", { Color = Color3.fromRGB(20, 12, 30), Thickness = thickness or 2.5 })
end

local function gradient(c1, c2, rotation)
	return new("UIGradient", { Color = ColorSequence.new(c1, c2), Rotation = rotation or 90 })
end

local function text(props)
	props.BackgroundTransparency = 1
	props.Font = props.Font or FONT
	props.TextColor3 = props.TextColor3 or WHITE
	props.TextScaled = props.TextScaled ~= false
	local l = new("TextLabel", props)
	textStroke(props.StrokeThickness).Parent = l
	return l
end

local function panel(props)
	props.BackgroundColor3 = props.BackgroundColor3 or Color3.fromRGB(24, 20, 38)
	props.BackgroundTransparency = props.BackgroundTransparency or 0.08
	local f = new("Frame", props)
	corner(18).Parent = f
	stroke(WHITE, 2, 0.82).Parent = f
	gradient(Color3.fromRGB(255, 255, 255), Color3.fromRGB(170, 160, 200), 90).Parent = f
	return f
end

local function button(props, c1, c2, onClick)
	local b = new("TextButton", {
		Size = props.Size,
		Position = props.Position,
		AnchorPoint = props.AnchorPoint,
		LayoutOrder = props.LayoutOrder,
		BackgroundColor3 = WHITE,
		AutoButtonColor = false,
		Text = "",
		Parent = props.Parent,
	})
	corner(props.Radius or 14).Parent = b
	gradient(c1, c2, 90).Parent = b
	stroke(Color3.fromRGB(20, 12, 30), 3, 0).Parent = b
	local scale = new("UIScale", { Parent = b })
	local inner = text({ Size = UDim2.fromScale(0.86, 0.62), Position = UDim2.fromScale(0.07, 0.19), Text = props.Text or "", Parent = b })
	if props.Key then
		Lang.Bind(inner, props.Key, props.Args)
	end
	b.MouseEnter:Connect(function()
		TweenService:Create(scale, TweenInfo.new(0.12), { Scale = 1.07 }):Play()
	end)
	b.MouseLeave:Connect(function()
		TweenService:Create(scale, TweenInfo.new(0.12), { Scale = 1 }):Play()
	end)
	b.MouseButton1Down:Connect(function()
		TweenService:Create(scale, TweenInfo.new(0.06), { Scale = 0.94 }):Play()
	end)
	b.MouseButton1Up:Connect(function()
		TweenService:Create(scale, TweenInfo.new(0.1, Enum.EasingStyle.Back), { Scale = 1.07 }):Play()
	end)
	b.Activated:Connect(function()
		Sfx.Play("pop")
	end)
	if onClick then
		b.Activated:Connect(onClick)
	end
	return b
end

local function popIn(frame)
	local s = frame:FindFirstChildOfClass("UIScale") or new("UIScale", { Parent = frame })
	s.Scale = 0.6
	frame.Visible = true
	TweenService:Create(s, TweenInfo.new(0.35, Enum.EasingStyle.Back, Enum.EasingDirection.Out), { Scale = 1 }):Play()
end

local pingSound = new("Sound", { SoundId = "rbxasset://sounds/electronicpingshort.wav", Volume = 0.4, Parent = SoundService })

--------------------------------------------------------------------------------
-- Racine + échelle responsive (mobile)
--------------------------------------------------------------------------------
local gui = new("ScreenGui", {
	Name = "NuggetHUD",
	ResetOnSpawn = false,
	ZIndexBehavior = Enum.ZIndexBehavior.Sibling,
	Parent = player:WaitForChild("PlayerGui"),
})
local uiScale = new("UIScale", { Parent = gui })
local function updateScale()
	local cam = Workspace.CurrentCamera
	if cam then
		uiScale.Scale = math.clamp(cam.ViewportSize.Y / 900, 0.55, 1.2)
	end
end
updateScale()
Workspace.CurrentCamera:GetPropertyChangedSignal("ViewportSize"):Connect(updateScale)

--------------------------------------------------------------------------------
-- Argent (haut centre)
--------------------------------------------------------------------------------
local cashPanel = panel({
	Size = UDim2.fromOffset(330, 74),
	Position = UDim2.new(0.5, 0, 0, 12),
	AnchorPoint = Vector2.new(0.5, 0),
	Parent = gui,
})
text({ Size = UDim2.fromOffset(56, 56), Position = UDim2.fromOffset(12, 9), Text = "💰", Parent = cashPanel })
local cashLabel = text({
	Size = UDim2.new(1, -84, 0, 48),
	Position = UDim2.fromOffset(72, 4),
	Text = "$0",
	TextXAlignment = Enum.TextXAlignment.Left,
	StrokeThickness = 3,
	Parent = cashPanel,
})
gradient(Color3.fromRGB(255, 240, 140), Color3.fromRGB(255, 170, 30), 90).Parent = cashLabel
local incomeLabel = text({
	Size = UDim2.new(1, -84, 0, 22),
	Position = UDim2.fromOffset(73, 48),
	Text = "+$0/s",
	TextColor3 = Color3.fromRGB(120, 255, 140),
	TextXAlignment = Enum.TextXAlignment.Left,
	Parent = cashPanel,
})

local multChip = panel({
	Size = UDim2.fromOffset(200, 30),
	Position = UDim2.new(0.5, 0, 0, 92),
	AnchorPoint = Vector2.new(0.5, 0),
	Parent = gui,
})
local multLabel = text({ Size = UDim2.new(1, -16, 1, -8), Position = UDim2.fromOffset(8, 4), Text = "", Parent = multChip })

--------------------------------------------------------------------------------
-- Boutons gauche
--------------------------------------------------------------------------------
local leftBar = new("Frame", {
	Size = UDim2.fromOffset(170, 220),
	Position = UDim2.new(0, 16, 0.5, 0),
	AnchorPoint = Vector2.new(0, 0.5),
	BackgroundTransparency = 1,
	Parent = gui,
}, {
	new("UIListLayout", { Padding = UDim.new(0, 12), SortOrder = Enum.SortOrder.LayoutOrder }),
})
leftBar.Size = UDim2.fromOffset(170, 290)

local rebirthPanel, shopPanel

local function togglePanel(p)
	if p.Visible then
		p.Visible = false
	else
		rebirthPanel.Visible = false
		shopPanel.Visible = false
		popIn(p)
	end
end

button(
	{ Size = UDim2.fromOffset(170, 58), Key = "ui.rebirthBtn", LayoutOrder = 1, Parent = leftBar },
	Color3.fromRGB(255, 120, 220),
	Color3.fromRGB(150, 60, 255),
	function()
		togglePanel(rebirthPanel)
	end
)
button(
	{ Size = UDim2.fromOffset(170, 58), Key = "ui.shopBtn", LayoutOrder = 2, Parent = leftBar },
	Color3.fromRGB(110, 255, 140),
	Color3.fromRGB(20, 170, 90),
	function()
		togglePanel(shopPanel)
	end
)
-- choix de la langue (sauvegardé)
button(
	{ Size = UDim2.fromOffset(170, 50), Key = "ui.langBtn", LayoutOrder = 3, Parent = leftBar },
	Color3.fromRGB(120, 200, 255),
	Color3.fromRGB(40, 110, 230),
	function()
		Lang.Toggle()
	end
)

--------------------------------------------------------------------------------
-- Panneau Rebirth
--------------------------------------------------------------------------------
rebirthPanel = panel({
	Size = UDim2.fromOffset(460, 360),
	Position = UDim2.fromScale(0.5, 0.5),
	AnchorPoint = Vector2.new(0.5, 0.5),
	Visible = false,
	Parent = gui,
})
text({ Size = UDim2.new(1, -40, 0, 46), Position = UDim2.fromOffset(20, 14), Text = "", Parent = rebirthPanel })
Lang.Bind(rebirthPanel:FindFirstChildOfClass("TextLabel"), "ui.rebirthTitle")
button({ Size = UDim2.fromOffset(40, 40), Position = UDim2.new(1, -52, 0, 12), Text = "✕", Radius = 20, Parent = rebirthPanel }, Color3.fromRGB(255, 110, 110), Color3.fromRGB(200, 40, 60), function()
	rebirthPanel.Visible = false
end)
local rbLevel = text({ Size = UDim2.new(1, -40, 0, 28), Position = UDim2.fromOffset(20, 66), Text = "", TextColor3 = Color3.fromRGB(255, 220, 120), Parent = rebirthPanel })
local rbCost = text({ Size = UDim2.new(1, -40, 0, 26), Position = UDim2.fromOffset(20, 110), Text = "", Parent = rebirthPanel })
local rbReq = text({ Size = UDim2.new(1, -40, 0, 26), Position = UDim2.fromOffset(20, 142), Text = "", Parent = rebirthPanel })
local rbReward = text({ Size = UDim2.new(1, -40, 0, 26), Position = UDim2.fromOffset(20, 186), Text = "", TextColor3 = Color3.fromRGB(120, 255, 140), Parent = rebirthPanel })
local rebirthWarn = text({
	Size = UDim2.new(1, -40, 0, 20),
	Position = UDim2.fromOffset(20, 222),
	Text = "",
	TextColor3 = Color3.fromRGB(255, 170, 170),
	Parent = rebirthPanel,
})
Lang.Bind(rebirthWarn, "ui.rebirthWarn")
button({ Size = UDim2.fromOffset(260, 64), Position = UDim2.new(0.5, 0, 1, -24), AnchorPoint = Vector2.new(0.5, 1), Key = "ui.rebirthGo", Parent = rebirthPanel }, Color3.fromRGB(255, 220, 90), Color3.fromRGB(255, 140, 30), function()
	local ok, key, args = Remotes.Rebirth:InvokeServer()
	if key then
		_G.__nuggetToast(Lang.T(key, args), ok and "epic" or "error", ok and "n.rebirthAll" or nil)
	end
	if ok then
		rebirthPanel.Visible = false
	end
end)

local function countOwnedAtLeast(rarityId)
	local minOrder = Config.RarityOrder(rarityId)
	local n = 0
	local map = Workspace:FindFirstChild("NuggetMap")
	if not map then
		return 0
	end
	for _, d in map:GetDescendants() do
		if d:IsA("Model") and d:GetAttribute("OwnerUserId") == player.UserId then
			local r = d:GetAttribute("Rarity")
			if r and Config.RarityOrder(r) >= minOrder then
				n += 1
			end
		end
	end
	return n
end

local function refreshRebirth()
	local rebirths = player:GetAttribute("Rebirths") or 0
	local cash = player:GetAttribute("Cash") or 0
	local req = Config.GetRebirth(rebirths + 1)
	local rarity = Config.RarityById[req.Rarity]
	local owned = countOwnedAtLeast(req.Rarity)
	rbLevel.Text = Lang.T("ui.rebirthLevel", { rebirths, rebirths + 1 })
	rbCost.Text = Lang.T("ui.rebirthCost", { cash >= req.Cost and "✅" or "❌", Util.Money(req.Cost) })
	rbReq.Text = Lang.T("ui.rebirthReq", { owned >= req.Count and "✅" or "❌", req.Count, "@r:" .. rarity.Id, math.min(owned, req.Count), req.Count })
	rbReward.Text = Lang.T("ui.rebirthReward", { math.floor(req.TotalBonus * 100 + 0.5), req.Slots })
end

--------------------------------------------------------------------------------
-- Boutique
--------------------------------------------------------------------------------
shopPanel = panel({
	Size = UDim2.fromOffset(520, 430),
	Position = UDim2.fromScale(0.5, 0.5),
	AnchorPoint = Vector2.new(0.5, 0.5),
	Visible = false,
	Parent = gui,
})
text({ Size = UDim2.new(1, -40, 0, 46), Position = UDim2.fromOffset(20, 14), Text = "", Parent = shopPanel })
Lang.Bind(shopPanel:FindFirstChildOfClass("TextLabel"), "ui.shopTitle")
button({ Size = UDim2.fromOffset(40, 40), Position = UDim2.new(1, -52, 0, 12), Text = "✕", Radius = 20, Parent = shopPanel }, Color3.fromRGB(255, 110, 110), Color3.fromRGB(200, 40, 60), function()
	shopPanel.Visible = false
end)
local shopList = new("ScrollingFrame", {
	Size = UDim2.new(1, -32, 1, -82),
	Position = UDim2.fromOffset(16, 70),
	BackgroundTransparency = 1,
	BorderSizePixel = 0,
	ScrollBarThickness = 6,
	AutomaticCanvasSize = Enum.AutomaticSize.Y,
	CanvasSize = UDim2.new(),
	Parent = shopPanel,
}, {
	new("UIListLayout", { Padding = UDim.new(0, 10), SortOrder = Enum.SortOrder.LayoutOrder }),
})

local function shopItem(item, isPass, order)
	local row = new("Frame", {
		Size = UDim2.new(1, -10, 0, 70),
		BackgroundColor3 = Color3.fromRGB(45, 38, 70),
		LayoutOrder = order,
		Parent = shopList,
	})
	corner(14).Parent = row
	stroke(WHITE, 1.5, 0.85).Parent = row
	text({ Size = UDim2.fromOffset(50, 50), Position = UDim2.fromOffset(10, 10), Text = item.Icon, Parent = row })
	local prefix = isPass and "pass" or "prod"
	local nameLabel = text({ Size = UDim2.new(1, -220, 0, 30), Position = UDim2.fromOffset(70, 8), Text = "", TextXAlignment = Enum.TextXAlignment.Left, Parent = row })
	Lang.Bind(nameLabel, prefix .. ":" .. item.Key)
	local descLabel = text({
		Size = UDim2.new(1, -220, 0, 20),
		Position = UDim2.fromOffset(70, 40),
		Text = "",
		TextColor3 = Color3.fromRGB(200, 195, 225),
		TextXAlignment = Enum.TextXAlignment.Left,
		Parent = row,
	})
	Lang.Bind(descLabel, prefix .. "d:" .. item.Key)
	local buy = button(
		{ Size = UDim2.fromOffset(130, 48), Position = UDim2.new(1, -140, 0.5, 0), AnchorPoint = Vector2.new(0, 0.5), Text = "R$ " .. item.Price, Parent = row },
		Color3.fromRGB(110, 255, 140),
		Color3.fromRGB(20, 170, 90),
		function()
			if item.Id == 0 then
				_G.__nuggetToast(Lang.T("ui.notConfigured"), "error")
			elseif isPass then
				if not player:GetAttribute(item.Attribute) then
					MarketplaceService:PromptGamePassPurchase(player, item.Id)
				end
			else
				MarketplaceService:PromptProductPurchase(player, item.Id)
			end
		end
	)
	if isPass then
		local inner = buy:FindFirstChildOfClass("TextLabel")
		local function refreshOwned()
			if player:GetAttribute(item.Attribute) then
				Lang.Bind(inner, "ui.owned")
			end
		end
		refreshOwned()
		player:GetAttributeChangedSignal(item.Attribute):Connect(refreshOwned)
	end
end

-- carte d'abonnement « Nugget Club » (en tête de la boutique)
do
	local sub = Config.Subscription
	local row = new("Frame", {
		Size = UDim2.new(1, -10, 0, 78),
		BackgroundColor3 = WHITE,
		LayoutOrder = 0,
		Parent = shopList,
	})
	corner(14).Parent = row
	gradient(Color3.fromRGB(255, 200, 60), Color3.fromRGB(255, 120, 40), 0).Parent = row
	stroke(Color3.fromRGB(20, 12, 30), 2.5, 0).Parent = row
	local nameLabel = text({ Size = UDim2.new(1, -200, 0, 32), Position = UDim2.fromOffset(16, 8), Text = "", TextXAlignment = Enum.TextXAlignment.Left, Parent = row })
	Lang.Bind(nameLabel, "ui.clubName")
	local descLabel = text({ Size = UDim2.new(1, -200, 0, 22), Position = UDim2.fromOffset(16, 44), Text = "", TextXAlignment = Enum.TextXAlignment.Left, Parent = row })
	Lang.Bind(descLabel, "ui.clubDesc")
	local buy = button(
		{ Size = UDim2.fromOffset(160, 52), Position = UDim2.new(1, -170, 0.5, 0), AnchorPoint = Vector2.new(0, 0.5), Text = "", Parent = row },
		Color3.fromRGB(150, 110, 255),
		Color3.fromRGB(90, 40, 200),
		function()
			if sub.Id == "" then
				_G.__nuggetToast(Lang.T("ui.notConfigured"), "error")
			elseif not player:GetAttribute("HasClub") then
				MarketplaceService:PromptSubscriptionPurchase(player, sub.Id)
			end
		end
	)
	local inner = buy:FindFirstChildOfClass("TextLabel")
	local function refresh()
		if player:GetAttribute("HasClub") then
			inner.Text = Lang.T("ui.clubActive")
		else
			inner.Text = Lang.Current() == "fr" and sub.PriceText or sub.PriceTextEn
		end
	end
	refresh()
	player:GetAttributeChangedSignal("HasClub"):Connect(refresh)
	Lang.Changed:Connect(refresh)
end

for i, pass in Config.GamePasses do
	shopItem(pass, true, i)
end
for i, product in Config.Products do
	shopItem(product, false, 100 + i)
end

--------------------------------------------------------------------------------
-- Notifications (bas centre)
--------------------------------------------------------------------------------
local toastHolder = new("Frame", {
	Size = UDim2.fromOffset(560, 300),
	Position = UDim2.new(0.5, 0, 1, -110),
	AnchorPoint = Vector2.new(0.5, 1),
	BackgroundTransparency = 1,
	Parent = gui,
}, {
	new("UIListLayout", {
		Padding = UDim.new(0, 8),
		VerticalAlignment = Enum.VerticalAlignment.Bottom,
		HorizontalAlignment = Enum.HorizontalAlignment.Center,
		SortOrder = Enum.SortOrder.LayoutOrder,
	}),
})

local TOAST_COLORS = {
	info = { Color3.fromRGB(90, 170, 255), Color3.fromRGB(50, 90, 220) },
	success = { Color3.fromRGB(100, 240, 130), Color3.fromRGB(20, 160, 90) },
	error = { Color3.fromRGB(255, 100, 100), Color3.fromRGB(190, 30, 60) },
	warning = { Color3.fromRGB(255, 210, 80), Color3.fromRGB(235, 130, 20) },
	epic = { Color3.fromRGB(255, 120, 230), Color3.fromRGB(130, 60, 255) },
}

-- Bruitage joué avec chaque notification (sinon : celui de son type)
local SFX_BY_KEY = {
	["n.bought"] = "coin",
	["n.boughtAll"] = "sparkle",
	["n.incoming"] = "shimmer",
	["n.sold"] = "coins",
	["n.lockOn"] = "slam",
	["n.lockOff"] = "boing",
	["n.returned"] = "ding",
	["n.hitDrop"] = "boing",
	["n.hitOk"] = "ding",
	["n.carryGo"] = "swoosh",
	["n.beingStolen"] = "glitch",
	["n.stealOk"] = "cash",
	["n.stolenFrom"] = "boing",
	["n.rebirthAll"] = "sparkle",
	["n.boostOn"] = "shimmer",
	["n.passThanks"] = "sparkle",
	["ui.eventStart"] = "boom",
}
local SFX_BY_KIND = { info = "pophi", success = "ding", error = "tick", warning = "swoosh", epic = "sparkle" }

local toastOrder = 0
local function toast(message, kind, key)
	local colors = TOAST_COLORS[kind] or TOAST_COLORS.info
	toastOrder += 1
	local f = new("Frame", {
		Size = UDim2.fromOffset(540, 44),
		BackgroundColor3 = WHITE,
		LayoutOrder = toastOrder,
		Parent = toastHolder,
	})
	corner(12).Parent = f
	gradient(colors[1], colors[2], 0).Parent = f
	stroke(Color3.fromRGB(20, 12, 30), 2.5, 0).Parent = f
	local label = text({ Size = UDim2.new(1, -24, 1, -12), Position = UDim2.fromOffset(12, 6), Text = message, Parent = f })
	popIn(f)
	local sfxName = (key and SFX_BY_KEY[key]) or SFX_BY_KIND[kind or "info"]
	if key == "n.bought" and kind == "epic" then
		sfxName = "cash" -- achat Légendaire ou mieux
	end
	if not Sfx.Play(sfxName) then
		pingSound:Play() -- bruitage pas encore importé : petit « ping » par défaut
	end
	if #toastHolder:GetChildren() > 6 then
		for _, c in toastHolder:GetChildren() do
			if c:IsA("Frame") then
				c:Destroy()
				break
			end
		end
	end
	task.delay(3.5, function()
		if f.Parent then
			TweenService:Create(f, TweenInfo.new(0.4), { BackgroundTransparency = 1 }):Play()
			TweenService:Create(label, TweenInfo.new(0.4), { TextTransparency = 1 }):Play()
			task.wait(0.4)
			f:Destroy()
		end
	end)
end
_G.__nuggetToast = toast
Remotes.Notify.OnClientEvent:Connect(function(key, args, kind)
	toast(Lang.T(key, args), kind, key)
end)
Lang.Changed:Connect(function()
	toast(Lang.T("ui.langChanged"), "info")
end)

--------------------------------------------------------------------------------
-- Bannière d'événement
--------------------------------------------------------------------------------
local banner = panel({
	Size = UDim2.fromOffset(480, 70),
	Position = UDim2.new(0.5, 0, 0, 132),
	AnchorPoint = Vector2.new(0.5, 0),
	Visible = false,
	Parent = gui,
})
local bannerTitle = text({ Size = UDim2.new(1, -24, 0, 36), Position = UDim2.fromOffset(12, 4), Text = "", Parent = banner })
local bannerDesc = text({ Size = UDim2.new(1, -24, 0, 24), Position = UDim2.fromOffset(12, 40), Text = "", TextColor3 = Color3.fromRGB(255, 240, 200), Parent = banner })

Remotes.Banner.OnClientEvent:Connect(function(eventId)
	toast(Lang.T("ui.eventStart", { "@e:" .. eventId }), "epic", "ui.eventStart")
end)

--------------------------------------------------------------------------------
-- Indicateur de vol
--------------------------------------------------------------------------------
local carry = panel({
	Size = UDim2.fromOffset(520, 54),
	Position = UDim2.new(0.5, 0, 1, -170),
	AnchorPoint = Vector2.new(0.5, 1),
	BackgroundColor3 = Color3.fromRGB(120, 20, 40),
	Visible = false,
	Parent = gui,
})
local carryLabel = text({ Size = UDim2.new(1, -24, 1, -14), Position = UDim2.fromOffset(12, 7), Text = "", Parent = carry })

local lockChip = panel({
	Size = UDim2.fromOffset(240, 34),
	Position = UDim2.new(1, -16, 0, 12),
	AnchorPoint = Vector2.new(1, 0),
	Visible = false,
	Parent = gui,
})
local lockLabel = text({ Size = UDim2.new(1, -16, 1, -8), Position = UDim2.fromOffset(8, 4), Text = "", Parent = lockChip })

local boostChip = panel({
	Size = UDim2.fromOffset(240, 34),
	Position = UDim2.new(1, -16, 0, 52),
	AnchorPoint = Vector2.new(1, 0),
	Visible = false,
	Parent = gui,
})
local boostLabel = text({ Size = UDim2.new(1, -16, 1, -8), Position = UDim2.fromOffset(8, 4), Text = "", TextColor3 = Color3.fromRGB(255, 230, 100), Parent = boostChip })

--------------------------------------------------------------------------------
-- Boucle de mise à jour
--------------------------------------------------------------------------------
local shownCash = player:GetAttribute("Cash") or 0
local lastCash = shownCash
local cashScale = new("UIScale", { Parent = cashPanel })

player:GetAttributeChangedSignal("Cash"):Connect(function()
	local c = player:GetAttribute("Cash") or 0
	if c > lastCash then
		cashScale.Scale = 1.06
		TweenService:Create(cashScale, TweenInfo.new(0.25, Enum.EasingStyle.Back), { Scale = 1 }):Play()
	end
	lastCash = c
end)

local slowTimer = 0
RunService.RenderStepped:Connect(function(dt)
	local target = player:GetAttribute("Cash") or 0
	shownCash += (target - shownCash) * math.min(1, dt * 10)
	if math.abs(target - shownCash) < 1 then
		shownCash = target
	end
	cashLabel.Text = Util.Money(shownCash)

	local now = Workspace:GetServerTimeNow()

	-- événement
	local endsAt = ReplicatedStorage:GetAttribute("EventEndsAt")
	if endsAt and endsAt > now then
		banner.Visible = true
		local eventId = ReplicatedStorage:GetAttribute("EventId") or ""
		bannerTitle.Text = Lang.T("e:" .. eventId) .. "  " .. Util.Time(endsAt - now)
		local desc = Lang.T("ed:" .. eventId)
		local gifter = ReplicatedStorage:GetAttribute("EventGifter")
		if gifter then
			desc ..= "  •  " .. Lang.T("ui.gifted", { gifter })
		end
		bannerDesc.Text = desc
		local c = ReplicatedStorage:GetAttribute("EventColor") or Color3.fromRGB(255, 170, 40)
		banner.BackgroundColor3 = c:Lerp(Color3.new(0, 0, 0), 0.45)
	else
		banner.Visible = false
	end

	-- vol en cours
	local carrying = player:GetAttribute("Carrying")
	carry.Visible = carrying ~= nil
	if carrying then
		carryLabel.Text = Lang.T("ui.carrying", { "@nf:" .. carrying })
		local pulse = 0.5 + 0.5 * math.sin(os.clock() * 6)
		carry.BackgroundColor3 = Color3.fromRGB(120, 20, 40):Lerp(Color3.fromRGB(200, 40, 60), pulse)
	end

	-- verrou
	local lockedUntil = player:GetAttribute("LockedUntil") or 0
	lockChip.Visible = lockedUntil > now
	if lockChip.Visible then
		lockLabel.Text = Lang.T("ui.locked", { Util.Time(lockedUntil - now) })
	end

	-- boost
	local boostUntil = player:GetAttribute("BoostUntil") or 0
	boostChip.Visible = boostUntil > now
	if boostChip.Visible then
		boostLabel.Text = Lang.T("ui.boost", { Util.Time(boostUntil - now) })
	end

	slowTimer += dt
	if slowTimer > 0.5 then
		slowTimer = 0
		incomeLabel.Text = Lang.T("ui.income", { Util.Money(player:GetAttribute("IncomePerSec") or 0) })
		local mult = player:GetAttribute("Multiplier") or 1
		multLabel.Text = Lang.T("ui.multChip", { player:GetAttribute("Rebirths") or 0, tostring(math.floor(mult * 100 + 0.5) / 100) })
			.. (player:GetAttribute("HasClub") and ("  •  " .. Lang.T("ui.clubChip")) or "")
		if rebirthPanel.Visible then
			refreshRebirth()
		end
	end
end)
