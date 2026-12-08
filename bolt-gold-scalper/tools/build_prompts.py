"""Recopie le code source actuel dans les prompts Bolt (blocs « ### Fichier `…` »)."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SOURCES = {
    "gold/config.ts": "gold/config.ts", "gold/indicators.ts": "gold/indicators.ts",
    "gold/strategy.ts": "gold/strategy.ts", "gold/capital.ts": "gold/capital.ts",
    "gold/runTick.ts": "gold/runTick.ts", "netlify/functions/gold-tick.ts": "netlify/functions/gold-tick.ts",
    "supabase/functions/gold-tick/index.ts": "supabase/functions/gold-tick/index.ts",
    "dax/config.ts": "dax/config.ts", "dax/runTick.ts": "dax/runTick.ts",
    "netlify/functions/dax-tick.ts": "netlify/functions/dax-tick.ts",
    "supabase/functions/dax-tick/index.ts": "supabase/functions/dax-tick/index.ts",
    "silver/config.ts": "silver/config.ts", "silver/runTick.ts": "silver/runTick.ts",
    "netlify/functions/silver-tick.ts": "netlify/functions/silver-tick.ts",
    "supabase/functions/silver-tick/index.ts": "supabase/functions/silver-tick/index.ts",
    "bots/runBot.ts": "bots/runBot.ts",
    "bots/gbpusd.ts": "bots/gbpusd.ts",
    "bots/us100.ts": "bots/us100.ts",
    "bots/us500.ts": "bots/us500.ts",
    "netlify/functions/gbpusd-tick.ts": "netlify/functions/gbpusd-tick.ts",
    "netlify/functions/us100-tick.ts": "netlify/functions/us100-tick.ts",
    "netlify/functions/us500-tick.ts": "netlify/functions/us500-tick.ts",
    "supabase/functions/gbpusd-tick/index.ts": "supabase/functions/gbpusd-tick/index.ts",
    "supabase/functions/us100-tick/index.ts": "supabase/functions/us100-tick/index.ts",
    "supabase/functions/us500-tick/index.ts": "supabase/functions/us500-tick/index.ts",
}
for name in ("PROMPT_BOLT_PARTIE_1.md", "PROMPT_BOLT_PARTIE_2.md", "PROMPT_BOLT_DAX.md", "PROMPT_BOLT_ARGENT.md",
             "PROMPT_BOLT_GBPUSD_US100_US500.md"):
    p = ROOT / name
    text = p.read_text(encoding="utf-8")
    def repl(m):
        src = SOURCES[m.group(2).split(" ")[0]]
        return f"{m.group(1)}```ts\n{(ROOT / src).read_text(encoding='utf-8').rstrip()}\n```"
    text = re.sub(r"(### Fichier `([^`]+?)`[^\n]*\n\n)```ts\n.*?\n```", repl, text, flags=re.S)
    p.write_text(text, encoding="utf-8")
    print("à jour :", name)
