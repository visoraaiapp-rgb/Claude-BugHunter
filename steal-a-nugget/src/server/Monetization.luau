--!nonstrict
-- Game Passes et produits Robux.

local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local Workspace = game:GetService("Workspace")

local Config = require(ReplicatedStorage.Shared.Config)
local BaseService = require(script.Parent.BaseService)
local EventService = require(script.Parent.EventService)
local Net = require(script.Parent.Net)
local StatsService = require(script.Parent.StatsService)

local Monetization = {}

local function passById(id)
	for _, pass in Config.GamePasses do
		if pass.Id ~= 0 and pass.Id == id then
			return pass
		end
	end
	return nil
end

-- Tag doré « 👑 VIP » au-dessus de la tête (avantage du Game Pass VIP)
local function addVipTag(player)
	if player:GetAttribute("VIPTagHooked") then
		return
	end
	player:SetAttribute("VIPTagHooked", true)
	local function apply(character)
		local head = character:WaitForChild("Head", 10)
		if not head or head:FindFirstChild("VIPTag") then
			return
		end
		local gui = Instance.new("BillboardGui")
		gui.Name = "VIPTag"
		gui.Size = UDim2.fromOffset(110, 34)
		gui.StudsOffset = Vector3.new(0, 2.8, 0)
		gui.MaxDistance = 90
		local label = Instance.new("TextLabel")
		label.Size = UDim2.fromScale(1, 1)
		label.BackgroundTransparency = 1
		label.Font = Enum.Font.FredokaOne
		label.Text = "👑 VIP"
		label.TextScaled = true
		label.TextColor3 = Color3.fromRGB(255, 214, 60)
		label.TextStrokeColor3 = Color3.fromRGB(90, 40, 0)
		label.TextStrokeTransparency = 0
		label.Parent = gui
		gui.Parent = head
	end
	if player.Character then
		task.spawn(apply, player.Character)
	end
	player.CharacterAdded:Connect(apply)
end

local function grantPass(player, pass)
	player:SetAttribute(pass.Attribute, true)
	if pass.Key == "VIP" then
		BaseService.RefreshPlot(player)
		addVipTag(player)
	end
end

function Monetization.CheckPasses(player)
	for _, pass in Config.GamePasses do
		if pass.Id ~= 0 then
			local ok, owns = pcall(MarketplaceService.UserOwnsGamePassAsync, MarketplaceService, player.UserId, pass.Id)
			if ok and owns then
				grantPass(player, pass)
			end
		end
	end
end

local handlers = {
	Boost = function(player)
		local t = Workspace:GetServerTimeNow()
		local current = math.max(player:GetAttribute("BoostUntil") or 0, t)
		player:SetAttribute("BoostUntil", current + 15 * 60)
		Net.Notify(player, "epic", "n.boostOn")
	end,
	FryRain = function(player)
		EventService.Start("FryRain", player.DisplayName)
	end,
}

function Monetization.Init()
	MarketplaceService.PromptGamePassPurchaseFinished:Connect(function(player, passId, purchased)
		local pass = passById(passId)
		if purchased and pass then
			grantPass(player, pass)
			StatsService.Inc("robux", pass.Price)
			Net.Notify(player, "epic", "n.passThanks", "@pass:" .. pass.Key)
		end
	end)

	MarketplaceService.ProcessReceipt = function(receipt)
		local player = Players:GetPlayerByUserId(receipt.PlayerId)
		if not player then
			return Enum.ProductPurchaseDecision.NotProcessedYet
		end
		for _, product in Config.Products do
			if product.Id ~= 0 and product.Id == receipt.ProductId then
				local handler = handlers[product.Key]
				if handler then
					local ok, err = pcall(handler, player)
					if ok then
						StatsService.Inc("robux", receipt.CurrencySpent)
						return Enum.ProductPurchaseDecision.PurchaseGranted
					end
					warn("[Monetization] Erreur :", err)
				end
				break
			end
		end
		return Enum.ProductPurchaseDecision.NotProcessedYet
	end
end

return Monetization
