import { findStrategy, loadCustomStrategies } from "@opentrader/bot-templates/server";
import {
  xprisma,
  type ExchangeAccountWithCredentials,
  TBotWithExchangeAccount,
  SmartTradeWithOrders,
} from "@opentrader/db";
import { logger } from "@opentrader/logger";
import { exchangeProvider } from "@opentrader/exchanges";
import { BotProcessing } from "./processing/index.js";
import { eventBus } from "@opentrader/event-bus";
import { ExchangeCode, MarketEvent } from "@opentrader/types";
import { EventEmitter } from "node:events";
import { OrderNotFound } from "ccxt";
import { MarketsStream } from "./streams/markets.stream.js";
import { OrderEvent, OrdersStream } from "./streams/orders.stream.js";
import { BotManager } from "./bot.manager.js";
import { TradeManager } from "./trade.manager.js";

function autoRestartEnabled() {
  return process.env.AUTO_RESTART_BOTS !== "false";
}

export class Platform {
  private ordersStream: OrdersStream;
  private marketStream: MarketsStream;
  private unsubscribeFromEventBus = () => {};
  private stopped = false;
  private orphanedOrdersTimer?: NodeJS.Timeout;
  private positionsTimer?: NodeJS.Timeout;
  private botManager: BotManager;
  private tradeManager: TradeManager;

  constructor(exchangeAccounts: ExchangeAccountWithCredentials[]) {
    EventEmitter.defaultMaxListeners = 0; // Disable Node.js max listeners warning

    this.ordersStream = new OrdersStream(exchangeAccounts);
    this.ordersStream.on("order", this.handleOrderEvent);

    this.marketStream = new MarketsStream([]);
    this.marketStream.on("market", this.handleMarketEvent);

    this.tradeManager = new TradeManager(this.ordersStream);
    this.botManager = new BotManager(this.ordersStream, this.marketStream, this.tradeManager);
  }

  async bootstrap() {
    const customStrategiesPath = process.env.CUSTOM_STRATEGIES_PATH;
    if (customStrategiesPath) await this.loadCustomStrategies(customStrategiesPath);

    await this.removeDeprecatedExchanges();

    // Bots actifs avant l'arrêt du serveur (veille, mise à jour, plantage) :
    // ils seront relancés une fois la plateforme prête.
    const botsToRestart = autoRestartEnabled()
      ? await xprisma.bot.custom.findMany({ where: { enabled: true }, select: { id: true, name: true } })
      : [];

    const restartIds = botsToRestart.map((bot: { id: number }) => bot.id);
    if (restartIds.length > 0) {
      // Reprise : ni annulation des ordres, ni détachement des trades en cours.
      await xprisma.bot.updateMany({ where: { id: { in: restartIds } }, data: { processing: false } });
    }
    await this.cleanOrphanedBots(restartIds);
    await this.cleanOrphanedTrades(restartIds);
    await this.ordersStream.create();
    await this.marketStream.create();

    this.unsubscribeFromEventBus = this.subscribeToEventBus();

    if (botsToRestart.length > 0) void this.restartBots(botsToRestart);

    // Ordres restés ouverts sur la plateforme alors qu'aucun bot ne les suit plus.
    void this.cancelOrphanedOrders();
    this.orphanedOrdersTimer = setInterval(() => void this.cancelOrphanedOrders(), 30 * 60_000);
    this.orphanedOrdersTimer.unref();

    setTimeout(() => void this.logPositions(), 60_000).unref(); // après la relance des bots
    this.positionsTimer = setInterval(() => void this.logPositions(), 60 * 60_000);
    this.positionsTimer.unref();
  }

  /** Relevé (lecture seule) des positions ouvertes sur les comptes Capital.com réels. */
  private async logPositions() {
    try {
      const accounts = await xprisma.exchangeAccount.findMany({
        where: { exchangeCode: ExchangeCode.CAPITALCOM, isPaperAccount: false },
      });
      for (const account of accounts) {
        const exchange = exchangeProvider.fromAccount(account as ExchangeAccountWithCredentials) as unknown as {
          ccxt: { fetchBalance(): Promise<{ info: { positions: { positions?: any[] } } }> };
        };
        const balance = await exchange.ccxt.fetchBalance();
        const positions = balance.info.positions.positions ?? [];
        const lines = positions.map(({ position: p, market: m }) =>
          `${m.epic} ${p.direction} ${p.size} @ ${p.level} (P/L ${p.upl ?? "?"} ${p.currency ?? ""}, ouverte ${p.createdDateUTC ?? "?"}, dealId ${p.dealId})`,
        );
        logger.info(
          `[Positions] [${account.name}] ${positions.length} position(s) ouverte(s)${lines.length ? ":\n  " + lines.join("\n  ") : ""}`,
        );
      }
    } catch (err) {
      logger.error(err, "[Positions] Relevé des positions impossible");
    }
  }

  /**
   * Annule chez l'échange les ordres « Placed » des trades de bots détachés (ref = null).
   * Ces trades ne sont plus suivis par aucun bot : leurs ordres ne seraient jamais gérés.
   * Les trades manuels (sans bot) ne sont pas concernés. Les positions ne sont pas fermées.
   * En cas d'échec (marché fermé, réseau…), l'ordre reste « Placed » et sera réessayé.
   */
  private async cancelOrphanedOrders() {
    try {
      const orders = await xprisma.order.findMany({
        where: {
          status: "Placed",
          exchangeOrderId: { not: null },
          smartTrade: { ref: null, botId: { not: null } },
        },
        include: { smartTrade: { include: { exchangeAccount: true } } },
      });
      if (orders.length === 0) return;

      logger.warn(`[Processor] Cancelling ${orders.length} orphaned order(s) left open on the exchange…`);
      for (const order of orders) {
        if (this.stopped) return;
        const { symbol, exchangeAccount } = order.smartTrade;
        const label = `Order { id: ${order.id}, ${order.side} ${order.quantity} ${symbol} @ ${order.price} }`;
        try {
          const exchange = exchangeProvider.fromAccount(exchangeAccount as ExchangeAccountWithCredentials);
          await exchange.cancelLimitOrder({ orderId: order.exchangeOrderId!, symbol });
          await xprisma.order.update({ where: { id: order.id }, data: { status: "Canceled" } });
          logger.info(`[Processor] Orphaned order canceled: ${label}`);
        } catch (err) {
          if (err instanceof OrderNotFound) {
            await xprisma.order.update({ where: { id: order.id }, data: { status: "Deleted" } });
            logger.info(`[Processor] Orphaned order already gone from the exchange: ${label}`);
          } else {
            logger.error(err, `[Processor] Unable to cancel orphaned order, will retry later: ${label}`);
          }
        }
      }
    } catch (err) {
      logger.error(err, "[Processor] Orphaned orders cleanup failed");
    }
  }

  /**
   * Relance les bots qui tournaient avant le redémarrage du serveur.
   * Désactivable avec AUTO_RESTART_BOTS=false.
   */
  private async restartBots(bots: Array<{ id: number; name: string }>) {
    logger.info(`[Processor] Restarting ${bots.length} bot(s) that were running before the shutdown…`);
    await Promise.all(bots.map((bot) => this.restartBot(bot)));
  }

  /**
   * Réessaie jusqu'à ce que la plateforme d'échange réponde (délai croissant, max 5 min).
   * Abandonne si l'utilisateur a arrêté le bot entre-temps.
   */
  private async restartBot({ id, name }: { id: number; name: string }) {
    for (let attempt = 1; !this.stopped; attempt++) {
      try {
        await this.botManager.start(id, { resume: true });
        logger.info(`[Processor] Bot restarted [id=${id} name=${name}]`);
        return;
      } catch (err) {
        logger.error(err, `[Processor] Unable to restart bot [id=${id} name=${name}] (attempt ${attempt})`);
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(30_000 * attempt, 300_000)).unref());
      const bot = await xprisma.bot.findUnique({ where: { id }, select: { enabled: true } });
      if (!bot?.enabled || this.botManager.isRunning(id)) return;
    }
  }

  async shutdown() {
    this.stopped = true;
    clearInterval(this.orphanedOrdersTimer);
    clearInterval(this.positionsTimer);
    // Les bots restent marqués actifs pour être relancés au prochain démarrage.
    await this.botManager.stopAll({ keepEnabled: autoRestartEnabled() });
    this.tradeManager.destroy();

    await this.ordersStream.destroy();
    this.marketStream.off("market", this.handleMarketEvent);
    this.marketStream.destroy();

    this.unsubscribeFromEventBus();
  }

  async removeDeprecatedExchanges() {
    const exchangeCodes = Object.values(ExchangeCode);

    const deprecatedExchanges = await xprisma.exchangeAccount.findMany({
      where: { exchangeCode: { notIn: exchangeCodes } },
    });

    if (deprecatedExchanges.length > 0) {
      logger.warn(`Some exchanges are not supported anymore. Removing exchange accounts…`);
      for (const exchangeAccount of deprecatedExchanges) {
        await xprisma.exchangeAccount.delete({ where: { id: exchangeAccount.id } });
        logger.warn(`Exchange account [${exchangeAccount.exchangeCode}] ${exchangeAccount.name} removed`);
      }
    }
  }

  /**
   * Stops enabled bots gracefully.
   * Does execute "stop" command on each bot, and then sets the bot status as disabled.
   */
  async stopEnabledBots(excludeIds: number[] = []) {
    const bots = await xprisma.bot.custom.findMany({
      where: { OR: [{ enabled: true }, { processing: true }], id: { notIn: excludeIds } },
      include: { exchangeAccount: true },
    });
    if (bots.length === 0) return;
    logger.info(`[Processor] Stopping ${bots.length} bots gracefully…`);

    for (let bot of bots) {
      // Check if the strategy function exists
      // If not, just mark the bot as disabled
      try {
        findStrategy(bot.template);
      } catch (err) {
        logger.warn(
          `[Processor] Strategy "${bot.template}" not found. ` +
            "The strategy may have been removed, or the CUSTOM_STRATEGIES_PATH env is incorrect. " +
            `Marking the bot as disabled [Bot ID: ${bot.id}, Name: ${bot.name}]`,
        );

        await xprisma.bot.custom.update({
          where: { id: bot.id },
          data: { enabled: false, processing: false },
        });

        continue;
      }

      bot = await xprisma.bot.custom.update({
        where: { id: bot.id },
        data: { enabled: false, processing: false },
        include: { exchangeAccount: true },
      });

      const botProcessor = new BotProcessing(bot);
      await botProcessor.processStopCommand();

      logger.info(`[Processor] Bot stopped [id=${bot.id} name=${bot.name}]`);
    }
  }

  /**
   * When the app starts, check if there are any enabled bots and stop them gracefully.
   * This is necessary because the previous process might have been interrupted,
   * and there are open orders that need to be closed on the exchange.
   */
  async cleanOrphanedBots(excludeIds: number[] = []) {
    const anyBotEnabled = await xprisma.bot.custom.findFirst({
      where: { OR: [{ enabled: true }, { processing: true }], id: { notIn: excludeIds } },
    });

    if (anyBotEnabled) {
      logger.warn(`[Processor] The previous process was interrupted, there are orphaned bots. Performing cleanup…`);
      await this.stopEnabledBots(excludeIds);
    }
  }

  /**
   * Cleans up trades left in an inconsistent state, e.g. from unexpected bot shutdowns.
   */
  async cleanOrphanedTrades(excludeBotIds: number[] = []) {
    const where = {
      ref: { not: null },
      OR: [{ botId: null }, { botId: { notIn: excludeBotIds } }],
    };
    const tradesCount = await xprisma.smartTrade.count({ where });

    if (tradesCount > 0) {
      logger.warn(
        `Found ${tradesCount} orphaned trades. This usually happens if the bot was stopped unexpectedly or crashed.`,
      );
      const result = await xprisma.smartTrade.updateMany({
        where,
        data: { ref: null },
      });

      logger.info(`Cleaned up ${result.count} orphaned trades.`);
    }
  }

  /**
   * Loads custom strategies from the specified directory.
   * @param fullPath Absolute path to the directory with custom strategies
   */
  async loadCustomStrategies(fullPath: string) {
    logger.info(`Loading custom strategies from dir: ${fullPath}`);
    const customStrategies = await loadCustomStrategies(fullPath);
    const customStrategiesCount = Object.keys(customStrategies).length;

    if (customStrategiesCount > 0) {
      logger.info(`Loaded ${customStrategiesCount} custom strategies`);
    } else {
      logger.warn("No custom strategies found");
    }
  }

  /**
   * Subscribes to event bus events:
   *
   * - When a bot started → Subscribe to candles channel
   * - When a bot stopped → Unsubscribe from candles channel
   * - When an exchange account was created → Start watching for orders status change (filled, canceled, etc)
   * - When an exchange account was deleted → Stop watching for orders
   * - When an exchange account was updated → Resubcribe to orders channel with new credentials
   */
  private subscribeToEventBus() {
    const onBeforeBotStarted = async (_data: TBotWithExchangeAccount) => {
      //
    };

    const startBot = async (bot: TBotWithExchangeAccount) => {
      await this.botManager.start(bot.id);
    };

    const onBotStarted = async (_data: TBotWithExchangeAccount) => {
      //
    };

    const stopBot = async (bot: TBotWithExchangeAccount) => {
      await this.botManager.stop(bot.id);
    };

    const onBeforeBotStopped = async (_data: TBotWithExchangeAccount) => {
      //
    };

    const onBotStopped = async (_bot: TBotWithExchangeAccount) => {
      //
    };

    const addExchangeAccount = async (exchangeAccount: ExchangeAccountWithCredentials) =>
      await this.ordersStream.addExchangeAccount(exchangeAccount);

    const removeExchangeAccount = async (exchangeAccount: ExchangeAccountWithCredentials) => {
      await this.ordersStream.removeExchangeAccount(exchangeAccount);
      exchangeProvider.removeByAccountId(exchangeAccount.id);
    };

    const updateExchangeAccount = async (exchangeAccount: ExchangeAccountWithCredentials) => {
      exchangeProvider.removeByAccountId(exchangeAccount.id);
      await this.ordersStream.updateExchangeAccount(exchangeAccount);
    };

    const onTradeCreated = async (trade: SmartTradeWithOrders) => {
      //
    };

    const onTradeCompleted = async (trade: SmartTradeWithOrders) => {
      //
    };

    eventBus.on("startBot", startBot);
    eventBus.on("onBeforeBotStarted", onBeforeBotStarted);
    eventBus.on("onBotStarted", onBotStarted);
    eventBus.on("stopBot", stopBot);
    eventBus.on("onBeforeBotStopped", onBeforeBotStopped);
    eventBus.on("onBotStopped", onBotStopped);
    eventBus.on("onExchangeAccountCreated", addExchangeAccount);
    eventBus.on("onExchangeAccountDeleted", removeExchangeAccount);
    eventBus.on("onExchangeAccountUpdated", updateExchangeAccount);
    eventBus.on("onTradeCreated", onTradeCreated);
    eventBus.on("onTradeCompleted", onTradeCompleted);

    // Return unsubscribe function
    return () => {
      eventBus.off("startBot", startBot);
      eventBus.off("onBeforeBotStarted", onBeforeBotStarted);
      eventBus.off("onBotStarted", onBotStarted);
      eventBus.off("stopBot", stopBot);
      eventBus.off("onBeforeBotStopped", onBeforeBotStopped);
      eventBus.off("onBotStopped", onBotStopped);
      eventBus.off("onExchangeAccountCreated", addExchangeAccount);
      eventBus.off("onExchangeAccountDeleted", removeExchangeAccount);
      eventBus.off("onExchangeAccountUpdated", updateExchangeAccount);
      eventBus.off("onTradeCreated", onTradeCreated);
      eventBus.off("onTradeCompleted", onTradeCompleted);
    };
  }

  handleMarketEvent = (event: MarketEvent) => {
    //
  };

  handleOrderEvent = async (_event: OrderEvent) => {
    //
  };
}

export async function bootstrapPlatform() {
  const exchangeAccounts = await xprisma.exchangeAccount.findMany();
  logger.info(`🏛️  Loaded ${exchangeAccounts.length} exchange account(s)`);

  const bot = await xprisma.bot.custom.findFirst({
    where: {
      label: "default",
    },
    include: { exchangeAccount: true },
  });
  logger.info(`🤖 Default bot: ${bot ? bot.label : "none"}`);

  const platform = new Platform(exchangeAccounts);

  await platform.bootstrap();

  return platform;
}
