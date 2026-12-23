# Sports: broadcasters and TV listings

The sports tab suggests channels for a match in this order:

1. The channel named in the external TV listing for that match. Listings come from FotMob's public `/tv-guide/no` and `/tv-guide/gb` pages, read from the page's JSON-LD `BroadcastEvent.publishedOn` data. The app never uses FotMob's `/api/`. Listings are cached for 6 hours. A failed fetch is retried after 20 minutes, and the last good copy is kept until then.
2. Other channels of the listed broadcaster, and channels whose guide entry around kick-off names both teams. Guide times include the provider and channel timeshift and the user's title overrides.
3. The competition's default rights holder in each country (the table below), when no listing is found.
4. Channel names that contain both teams, then the old name search.

Norway comes before the UK. ESPN's own broadcast data is US-only and is not used.

## Default rights table (checked December 2026)

| Competition | Norway | UK |
|---|---|---|
| Premier League | Viaplay | Sky Sports, TNT Sports |
| Championship | Viaplay (to 2028) | Sky Sports |
| FA Cup | Viaplay | TNT Sports, BBC (2025-26 to 2028-29) |
| Carabao Cup | Viaplay | Sky Sports (2024-29), ITV (selected matches to 2026-27) |
| Community Shield | not verified | TNT Sports |
| Champions League | TV 2 (2024-27) | TNT Sports, Prime Video (to 2027) |
| Europa League, Conference League | Viaplay, TV 2 | TNT Sports |
| UEFA Super Cup | not verified | TNT Sports (2026) |
| La Liga | Viaplay | Premier Sports |
| Copa del Rey | Disney+ (Nordics, to 2029-30) | Premier Sports (from December 2025) |
| Coppa Italia | not verified | Premier Sports (2025-26) |
| Bundesliga, Ligue 1 | Viaplay | not set |

Left out because no current source confirmed them: Norway for the Community Shield, UEFA Super Cup, DFB-Pokal, Coppa Italia, Coupe de France, Club World Cup and the national super cups; the UK for the DFB-Pokal, Coupe de France, the national super cups and the Club World Cup (next edition 2029).

Sources:
- Viaplay and TV 2 Norway sharing football rights (Viaplay Group release, July 2025): https://www.inderes.dk/en/releases/viaplay-group-viaplay-and-tv-2-norway-collaborate-to-make-selected-football-rights-more-accessible
- TV 2 Champions League renewal in Norway: https://www.sportcal.com/media/tv2-in-norwegian-ucl-media-rights-renewal/
- Viaplay UEFA club competitions in the Nordics: https://www.sportcal.com/media/viaplay-lands-uefa-club-competitions-in-nordics-btv-extends-in-bulgaria/
- Disney+ Copa del Rey in the Nordics: https://www.sportcal.com/news/disney-adds-to-live-sports-offering-with-copa-del-rey-in-the-nordics/
- Viaplay Championship and Carabao Cup: https://www.broadbandtvnews.com/2022/05/23/viaplay-secures-championship-and-carabao-cup-rights/
- BBC and TNT Sports FA Cup through 2028-29: https://www.sportcal.com/media/bbc-confirms-deal-with-tnt-to-retain-fa-cup-rights-through-2028-29/
- Sky Sports EFL deal: https://www.skysports.com/football/news/11095/12873679/sky-sports-agrees-new-five-year-efl-deal-over-1000-matches-per-season
- Sky Sports and ITV Carabao Cup: https://www.skysports.com/football/news/11095/13145512/sky-sports-and-itv-agree-deal-to-show-select-carabao-cup-and-efl-championship-fixtures-free-to-air-from-2025
- TNT Sports Community Shield: https://www.gbnews.com/sport/football/itv-sports-community-shield-tnt-crystal-palace-liverpool
- UEFA Super Cup broadcasters: https://uefa.com/uefasupercup/news/02a8-2154ac408a1c-c4d889234689-1000--where-to-watch-the-uefa-super-cup-tv-broadcast-partners-li/

## Overriding the table

The preference `sports_broadcaster_overrides` holds JSON with three optional keys, which are merged over the defaults:

```json
{
  "countries": ["gb", "no"],
  "broadcasters": [{ "id": "viaplay-no", "name": "Viaplay", "country": "no", "channelPatterns": ["v sport", "viaplay"], "listingNames": ["viaplay", "v sport"] }],
  "competitions": { "soccer-eng.1": { "no": ["viaplay-no"] } }
}
```

A broadcaster with an existing id replaces the default one. A competition row replaces the default for the countries it names.

There is no settings screen for it yet. Channel names are compared after the region prefix (`NO|`, `NO:`, `|NO|`, `[NO]`) and quality suffixes (`HD`, `FHD`, `UHD`, `4K`) are removed.
