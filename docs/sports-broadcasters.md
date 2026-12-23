# Sports: broadcasters and TV listings

The sports tab suggests channels for a match in this order:

1. The channel named in the external TV listing for that match. Listings come from FotMob's public `/tv-guide/no`, `/tv-guide/se`, `/tv-guide/da` and `/tv-guide/gb` pages, read from the page's JSON-LD `BroadcastEvent.publishedOn` data. Denmark is `/tv-guide/da`: `/tv-guide/dk` only redirects there, and the app keeps the country code `dk`. The app never uses FotMob's `/api/`. Listings are cached for 6 hours. The countries are fetched in parallel, and each one fails on its own without stopping the others. A failed fetch is retried after 20 minutes, and the last good copy is kept until then.
2. Other channels of the listed broadcaster, and channels whose guide entry around kick-off names both teams. Guide times include the provider and channel timeshift and the user's title overrides.
3. The competition's default rights holder in each country (the table below), when no listing is found.
4. Channel names that contain both teams, then the old name search.

Norway comes first, then Sweden and Denmark, then the UK.

For football, the app also reads the English-speaking countries' guides: `/tv-guide/us`, `/ca`, `/au`, `/nz`, `/ie` and `/za` (all checked on 23 December 2026 and listing every Premier League match of 26 December; Ireland lists only some matches, and South Africa names DStv Now alone for some). When FotMob has no US listing for a match, ESPN's US broadcast names for it (`USA Net`, `Peacock`) count as the US listing. Channels from these countries rank after the user's own countries when no language filter is set, so the order without a filter stays Norway, Scandinavia, the UK, then the rest.

## Broadcasters per country

A channel is matched to a broadcaster of its own country (the country read from its label), longest name pattern first. Patterns for Sweden and Denmark were checked against a real provider list in December 2026:

| Country | Broadcaster | Channel names | FotMob listing names |
|---|---|---|---|
| Sweden | Viaplay | V Sport 1, V Sport Extra, V Sport Premium, V Sport Ultra, V Fotboll / V Sport Football, Viaplay Sport | Viaplay SE, V Sport ..., V Ultra HD |
| Sweden | TV4 | TV4 Fotboll, TV4 Sportkanalen, TV4 Live 1-5 | TV4 Fotboll, TV4 Play Sport |
| Sweden | DAZN, Prime Video | DAZN ..., Prime Video ... | DAZN Sverige, Prime Video (SE) |
| Denmark | Viaplay | V Sport Ultra, TV3 Max, TV3 Sport, TV3+, Viaplay Sport News | Viaplay DK, TV3 Max, TV3 Sport, TV3 Plus, Viasat Ultra HD |
| Denmark | TV 2 | TV 2 Sport, TV 2 Sport X | TV 2 |
| Denmark | See, DAZN, Prime Video | See, DAZN ..., Prime Video ... | See, DAZN Danmark, Prime Video (DK) |

English-speaking countries (patterns checked against the same provider list):

| Country | Broadcaster | Channel names | FotMob listing names |
|---|---|---|---|
| US | NBC, USA Network, Peacock | NBC stations and NBC Sports (not NBC news, LX, Bravo or regional NBC Sports channels), USA Network, Peacock event slots | NBC, NBCSN, NBC Sports Network, USA Network, Peacock |
| US | CBS, Fox, beIN SPORTS | CBS Sports ..., Fox Sports ..., beIN SPORTS (not `en Español`) | as named |
| Canada | Fubo, DAZN | Fubo Sports ..., DAZN ... | Fubo Sports CA, DAZN Canada |
| Australia | Stan Sport, beIN SPORTS | Stan event slots, beIN SPORTS ... | Stan Sport |
| New Zealand | Sky Sport | Sky Sport 1-9, Sky Sport Premier League | Sky Sports Premier League |
| Ireland | Sky Sports, TNT Sports, Premier Sports | as named, with an `IE:`/`IRL:` label | Sky Sports ..., TNT Sports ..., Premier Sports ... |
| South Africa | SuperSport | DStv SuperSport ... | SuperSport ..., DStv Now |

A broadcaster of these countries only claims channels that carry a country label (`NZ: SKY SPORT 1`), so an unlabelled `4K: SKY SPORT` stays with the UK. Listing names for apps (`NBC Sports app`, `... online`) match no channel. Each of these countries keeps up to 80 of its own broadcaster channels, the listed ones first, apart from the usual cap of 600, so UK and Norwegian lookalikes cannot crowd them out.

Listing names that differ from the channel name are mapped: `V Ultra HD` and `Viasat Ultra HD` to `V Sport Ultra`, and `V Sport Football` to `V Fotboll`. A name listed in more than one country (`V Sport 1`) counts as listed in each of them.

## Default rights table (checked December 2026)

| Competition | Norway | Sweden | Denmark | UK |
|---|---|---|---|---|
| Premier League | Viaplay | Viaplay (Prime Video has the early Saturday match, to 2027-28) | Viaplay (Prime Video has the early Saturday match, to 2027-28) | Sky Sports, TNT Sports |
| Championship | Viaplay (to 2028) | Viaplay (to 2028) | Viaplay (to 2028) | Sky Sports |
| FA Cup | Viaplay | not verified | not verified | TNT Sports, BBC (2025-26 to 2028-29) |
| Carabao Cup | Viaplay | not verified | not verified | Sky Sports (2024-29), ITV (selected matches to 2026-27) |
| Community Shield | not verified | not verified | not verified | TNT Sports |
| Champions League | TV 2 (2024-27) | not verified | not verified | TNT Sports, Prime Video (to 2027) |
| Europa League, Conference League | Viaplay, TV 2 | not verified | not verified | TNT Sports |
| UEFA Super Cup | not verified | not verified | not verified | TNT Sports (2026) |
| La Liga | Viaplay | not verified | not verified | Premier Sports |
| Copa del Rey | Disney+ (Nordics, to 2029-30) | not verified | not verified | Premier Sports (from December 2025) |
| Coppa Italia | not verified | not verified | not verified | Premier Sports (2025-26) |
| Bundesliga, Ligue 1 | Viaplay | not verified | not verified | not set |

Premier League in the English-speaking countries (2025-26 to 2027-28, from the Premier League's own list): US NBC Sports (NBC, USA Network, Peacock), Canada Fubo, Australia Stan Sport, New Zealand Sky Sport, Ireland Sky Sports, TNT Sports and Premier Sports, South Africa SuperSport. The other competitions have no default rows for these countries; their listings still count.

Left out because no current source confirmed them: Norway for the Community Shield, UEFA Super Cup, DFB-Pokal, Coppa Italia, Coupe de France, Club World Cup and the national super cups; Sweden and Denmark for everything except the Premier League and the Championship; the UK for the DFB-Pokal, Coupe de France, the national super cups and the Club World Cup (next edition 2029). Prime Video's early Saturday match in Sweden and Denmark is not a default row, because the FotMob listing names it for that match.

Sources:
- Premier League broadcast partners 2025-2028 by country (13 May 2025): https://www.premierleague.com/en/news/3703577/premier-league-broadcast-deals-for-2025-2028
- Viaplay Premier League rights in the Nordics to 2027-28 and the Prime Video sublicence in Sweden and Denmark: https://www.sportcal.com/media/amazon-to-show-premier-league-in-denmark-and-sweden-through-viaplay-deal/
- Viaplay Championship rights in Sweden, Norway, Denmark, Finland and Iceland through 2028 (February 2026): https://www.insideworldfootball.com/2026/02/23/viaplay-adds-efl-championship-english-football-output/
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
  "countries": ["gb", "no", "se", "dk"],
  "broadcasters": [{ "id": "viaplay-no", "name": "Viaplay", "country": "no", "channelPatterns": ["v sport", "viaplay"], "listingNames": ["viaplay", "v sport"] }],
  "competitions": { "soccer-eng.1": { "no": ["viaplay-no"] } }
}
```

A broadcaster with an existing id replaces the default one. A competition row replaces the default for the countries it names. A fourth key, `englishCountries` (default `["us", "ca", "au", "nz", "ie", "za"]`), sets which English-speaking guides are read for football; `[]` turns them off.

There is no settings screen for it yet.

## How channel labels are read

`channelLabels.ts` reads each provider label before it is compared:

- The country comes from the name prefix (`NO:`, `NO|`, `|NO|`, `[NO]`, `NO V SPORT 1` when the category says NO, `AU (STAN 46) |`), else the category head (`NO| NORWAY`), else the EPG id's ending (`vsportultra.no`). Service prefixes such as `VIP:`, `GOLD:`, `NOW:`, `PRIME:` and `4K:` are dropped and the category decides. When name and category use the same head code, the category's meaning wins (`UK|` for Ukraine).
- Quality tags are removed, including superscript ones (`ᴴᴰ`, `ᴿᴬᵂ`, `ⱽᴵᴾ`, `³⁸⁴⁰ᴾ`, `ʰᵉᵛᶜ`). Copies of one channel in one country become one row, the best copy first (FHD, HD, RAW, UHD, plain, SD; HEVC and backup copies lower), with the number of other copies kept.
- Separator rows (`##### NORWAY #####`), empty event slots (`:Viaplay NO 21`, `NO EVENT STREAMING`), finished events (`End |`, `ENDED |`) and film, series, 24/7, replay, radio and kids categories are never suggested.
- Event channels (PPV/EVENT categories, or a date in the name) count only when their name or EPG names both teams, and only if a date in the name is within a day of kick-off. A broadcaster's channels for another sport (`V Sport Golf`) do not count as that broadcaster's football.

Country order is the user's order with Sweden and Denmark together right after Norway (default NO, SE, DK, GB; SE and DK share one place when ranking). Leaving `se` and `dk` out of the `countries` override stops their listings from being fetched. Each suggestion gets a likely language from its country: NO is Norwegian; SE and DK are Scandinavian; UK, US, IE, AU, NZ, ZA, Jamaica, Trinidad and English-language Canada are English. The language filter keeps a few rows of each group beyond the usual 15: 5 for Norwegian and Scandinavian, 40 for English. With a filter on, the strongest evidence comes first (listed channel, then guide or name match, then other channels of a listed broadcaster), and channels with the same score take turns by broadcaster, so SuperSport, Sky NZ and NBC each show before any one of them fills the list. Lists longer than 15 fold behind `Show all`.

The phone remote gets the whole result for each match, with the language tag, group, reserve flag, score and filtered order of every stream, and filters on the phone in the same order as the app (8 rows, then `Show all`; its chip choice is kept in the phone's browser). The sports probe ranking window reads the language of plain search results from name, category and EPG id, tags each row and uses the app's filter choice.

### English and the feeds around it

Checked against a real provider list (58,000 rows) in December 2026, in this order:

1. Spanish (ES) first: names with Universo, Telemundo, TUDN, Univision, UniMás, Galavisión, Deportes, Español, Spanish, Latino or ViX, and `LATIN`, Telemundo or Univision categories. This keeps `US: TUDN EXTRA 1`, `TUBI: BEIN SPORTS XTRA EN ESPAÑOL` and `CA EN: UNIVISION HD` out of English.
2. French Canada (FR): a Canadian channel whose category or name says FR, French, Québec, RDS, TVA, ICI or Noovo.
3. English by name or category, whatever the country label: `ENGLISH` (`8K: beIN SP⚽RTS 1 ENGLISH` in an Arabic category, `ENGLISH:` rows in `ASIA| ENGLISH`), SuperSport (DStv rows labelled ZA, KE or NG), StarHub Hub Premier and Hub Sports (`SG:`, `MY:`), SportsMax and Flow Sports (`CRB:`), ESPN Caribbean, Willow, and categories ending in `EN` (`CA| SPORTS EN`).
4. The country: the countries listed above are English. `CR| CARIBBEAN AMP` is the English-speaking Caribbean, not Costa Rica (`CR| HAITI` stays HT).

A service prefix that is not a country (`RK:` for Roku, `NY:`, `WA:`) in a US, UK, Irish, Australian, New Zealand or Canadian category takes the category's country. A football standing in for the letter o (`SP⚽RTS`) is read as an o.

Left as they are, because the language is mixed or unknown: Hong Kong Now Premier Sports (Cantonese and English), Indian sports channels in `ASIA| SPORTS`, Philippine Premier Sports, beIN MENA channels without `ENGLISH`, Indian entertainment channels labelled `UK:` in `ASIA| UK` (tagged EN; none carry football), and Vidio EPL rows in the UK category (kept English, as the provider files them).
