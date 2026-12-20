import type { RuleGroupType } from "react-querybuilder";

import { BarSize, isIndicatorValue } from "@opentrader/types";
import { isGroup } from "./utils.js";

export function extractTimeframes(entryConditions: RuleGroupType | undefined) {
  const timeframes: BarSize[] = [];
  if (!entryConditions?.rules) return timeframes;

  for (const rule of entryConditions.rules) {
    if (isGroup(rule)) {
      timeframes.push(...extractTimeframes(rule));
    } else {
      if (isIndicatorValue(rule.value)) {
        timeframes.push(rule.value.timeframe);
      }
    }
  }

  return [...new Set(timeframes)];
}
