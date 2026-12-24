# Comments moved out of code

Blocks of 4+ comment lines are moved here by .claude/hooks/strip-comment-bloat.py; the code keeps a one-line pointer.

## teamChannelMatcher.ts line 1 (7 lines, 2026-12-24)

```
/**
 * Team → Channel matcher.
 *
 * Maps sports teams to provider channels so a game can be watched with one tap.
 * Supports configurable matching strategy (Full City + Team, Smart Match, Nicknames)
 * and source / category scoping per league.
 */
```

## teamChannelMatcher.ts line 30 (4 lines, 2026-12-24)

```
/**
 * Known city/location prefixes used in major sports team names.
 * Multi-word prefixes must be listed before single-word ones so they match greedily.
 */
```

## teamChannelMatcher.ts line 331 (4 lines, 2026-12-24)

```
/**
 * Tokenizes a channel or team name. NFKD turns provider markers such as ᴴᴰ, ᴿᴬᵂ and ⱽᴵᴾ
 * into plain "hd", "raw" and "vip"; "+" is kept for names like "City+".
 */
```

## teamChannelMatcher.ts line 378 (4 lines, 2026-12-24)

```
/**
 * Event channels carry one fixture ("Hull City v Leeds United", "PSF07 | 14:30 ...",
 * "(2026-12-30 06:20:50)"). They are right for one match only, so they are never team links.
 */
```

