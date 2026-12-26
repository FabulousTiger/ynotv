# Sports: broadcasters and TV listings

The sports tab suggests channels for a match in this order:

1. The channel named in the external TV listing for that match. Listings come from FotMob's public `/tv-guide/no`, `/tv-guide/se`, `/tv-guide/da` and `/tv-guide/gb` pages, read from the page's JSON-LD `BroadcastEvent.publishedOn` data. Denmark is `/tv-guide/da`: `/tv-guide/dk` only redirects there, and the app keeps the country code `dk`. The app never uses FotMob's `/api/`. Listings are cached for 6 hours. The countries are fetched in parallel, and each one fails on its own without stopping the others. A failed fetch is retried after 20 minutes, and the last good copy is kept until then.
2. Channels whose guide entry around kick-off names both teams (guide times include the provider and channel timeshift and the user's title overrides), then channels whose own name states the match.
3. The channels a provider named after one of the two clubs ("Club channels" below), as a suggestion.
4. Other channels of the listed broadcaster.
5. The competition's default rights holder in each country (the table below), when no listing is found.
6. The old name search.

Norway comes first, then Sweden and Denmark, then the UK.

For football, the app also reads the English-speaking countries' guides: `/tv-guide/us`, `/ca`, `/au`, `/nz`, `/ie` and `/za` (all checked on 23 December 2026 and listing every Premier League match of 26 December; Ireland lists only some matches, and South Africa names DStv Now alone for some). When FotMob has no US listing for a match, ESPN's US broadcast names for it (`USA Net`, `Peacock`) count as the US listing. Channels from these countries rank after the user's own countries when no language filter is set, so the order without a filter stays Norway, Scandinavia, the UK, then the rest.

## What a listing proves

- `Sky Sports+` and `Sky Sports+ app` are Sky's stream, which carries up to ten EFL matches at once. Only `Sky Sports+ HD`, or the football guide showing the match live, points to the TV channel. `NOW` is a stream too. The match card shows these names with `(streaming only)`.
- A channel that one guide names for two different matches starting within 90 minutes of each other proves neither, however the guide spells it, so it is only a suggestion (`TV GB, several matches: ...`). Goals shows and multi-match programmes do not count as a second match.

## Club channels

Some providers have one channel per club, with the league in the prefix or category (`LEAGUE2X: EXAMPLE TOWN`). `clubChannels.ts` suggests the home and the away club's channel when the rest of the name is exactly the club and the league belongs to the club's country. With only a word such as `FOOTBALL`, the country has to be named too. Radio, replay, 24/7, women's, youth and other sports' channels are left out, and so are a fixture that ends in the club (`EFL: Alpha - Example Town`) and a club channel whose own guide names another match. They are listed under `Might show it`.

## Channels named after the match

`SVC 04: 15:00 Alpha vs Beta 26/12` is fetched from the channel list with every known spelling of both teams (`Utd` is `United`; `Swansea` or `Stoke` alone is enough, a city shared by two clubs such as `Bristol` is not), so it does not depend on the plain name search, and the usual limit of 15 never drops it. It ranks above club channels and above other channels of a listed broadcaster. A date in the name (`26/12`, `26.12`, `12-26-2026`) has to be within a day of kick-off; scores, versions and times are not read as dates. Without a date, `Beta vs Alpha` is taken as the return fixture. Women's and youth matches, highlights, replays, studio and goals shows are rejected.

## Broadcasters per country

A channel is matched to a broadcaster of its own country (the country read from its label), longest name pattern first. Typical provider labels for Sweden and Denmark include the following.

| Country | Broadcaster | Channel names | FotMob listing names |
|---|---|---|---|
| Sweden | Viaplay | V Sport 1, V Sport Extra, V Sport Premium, V Sport Ultra, V Fotboll / V Sport Football, Viaplay Sport | Viaplay SE, V Sport ..., V Ultra HD |
| Sweden | TV4 | TV4 Fotboll, TV4 Sportkanalen, TV4 Live 1-5 | TV4 Fotboll, TV4 Play Sport |
| Sweden | DAZN, Prime Video | DAZN ..., Prime Video ... | DAZN Sverige, Prime Video (SE) |
| Denmark | Viaplay | V Sport Ultra, TV3 Max, TV3 Sport, TV3+, Viaplay Sport News | Viaplay DK, TV3 Max, TV3 Sport, TV3 Plus, Viasat Ultra HD |
| Denmark | TV 2 | TV 2 Sport, TV 2 Sport X | TV 2 |
| Denmark | See, DAZN, Prime Video | See, DAZN ..., Prime Video ... | See, DAZN Danmark, Prime Video (DK) |

English-speaking countries

| Country | Broadcaster | Channel names | FotMob listing names |
|---|---|---|---|
| US | NBC, NBCSN, USA Network, Peacock | NBC stations (not NBC news, LX, Bravo or regional NBC Sports channels), NBCSN / NBC Sports Network, USA Network, Peacock event slots | `NBC` exactly for the stations; NBCSN ..., NBC Sports ... for NBCSN; USA Network, Peacock |
| US | CBS, Fox, beIN SPORTS | CBS Sports ..., Fox Sports ..., beIN SPORTS (not `en Español`) | as named |
| Canada | Fubo, DAZN | Fubo Sports ..., DAZN ... | Fubo Sports CA, DAZN Canada |
| Australia | Stan Sport, beIN SPORTS | Stan event slots, beIN SPORTS ... | Stan Sport |
| New Zealand | Sky Sport | Sky Sport 1-9, Sky Sport Premier League | Sky Sports Premier League |
| Ireland | Sky Sports, TNT Sports, Premier Sports | as named, with an `IE:`/`IRL:` label | Sky Sports ..., TNT Sports ..., Premier Sports ... |
| South Africa | SuperSport | DStv SuperSport ... | SuperSport ..., DStv Now |
| US | ESPN | ESPN, ESPN2, ESPN+ (not Deportes, News, U or The Ocho) | ESPN ... |
| Canada | TSN, Sportsnet, OneSoccer, beIN SPORTS | TSN 1-5 (not RDS), Sportsnet ..., One Soccer, beIN Sports; `CA EN:` is read as a Canada prefix | as named |
| New Zealand | beIN SPORTS, DAZN, TVNZ | as named, with an `NZ:` label | as named |
| Ireland | DAZN, RTÉ, Virgin Media | DAZN ..., RTE One/Two, Virgin Media One-Four | as named |
| South Africa | StarTimes, SABC | StarTimes ..., SABC 1-3 | as named |
| UK | DAZN | DAZN ... (an unlabelled `DAZN` stays Norwegian) | DAZN |

Some providers offer only event slots for a broadcaster. These slots are suggested only when the channel name or guide names both teams.

A broadcaster of these countries only claims channels that carry a country label (`NZ: SKY SPORT 1`), so an unlabelled `4K: SKY SPORT` stays with the UK. Listing names for apps (`NBC Sports app`, `... online`) and streaming services of TV companies (ESPN+, Paramount+, Fox One, TSN+, Sportsnet+) match no channel family and never make a TV channel count as listed, not even one with the same name. FotMob's 26 December 2026 Championship listings for the US name Paramount+ alone for 5 of 7 matches, so the Championship has no US default row. Each of these countries keeps up to 80 of its own broadcaster channels, the listed ones first, apart from the usual cap of 600, so UK and Norwegian lookalikes cannot crowd them out.

Listing names that differ from the channel name are mapped: `V Ultra HD` and `Viasat Ultra HD` to `V Sport Ultra`, and `V Sport Football` to `V Fotboll`. A name listed in more than one country (`V Sport 1`) counts as listed in each of them.

## Default rights table (checked December 2026)

### Norway, Sweden, Denmark

| Competition | Norway | Sweden | Denmark |
|---|---|---|---|
| Premier League | Viaplay | Viaplay (Prime Video has the early Saturday match, to 2027-28) | Viaplay (same) |
| Championship | Viaplay (to 2028) | Viaplay (to 2028) | Viaplay (to 2028) |
| FA Cup, Carabao Cup | Viaplay | not verified | not verified |
| Champions League | TV 2 (2024-27) | not verified | not verified |
| Europa League, Conference League | Viaplay, TV 2 | not verified | not verified |
| La Liga, Bundesliga, Ligue 1 | Viaplay | not verified | not verified |
| Copa del Rey | Disney+ (to 2029-30) | not verified | not verified |

### English-speaking countries and the UK

A number is the source in the list below. `-` means no current source was found, or the holder has no television channel; listings still count there.

| Competition | UK | US | Canada | Australia | New Zealand | Ireland | South Africa |
|---|---|---|---|---|---|---|---|
| Premier League | Sky, TNT | NBC, USA, Peacock (1) | Fubo (1) | Stan (1) | Sky (1) | Sky, TNT, Premier (1) | SuperSport (1) |
| Championship | Sky | - (Paramount+ only, 2) | DAZN (2) | beIN (2) | beIN (2) | Sky (3) | SuperSport (2) |
| FA Cup | TNT, BBC | ESPN (4) | Sportsnet (4) | Stan (4) | beIN (4) | TNT (3) | - |
| Carabao Cup | Sky, ITV | CBS (2) | DAZN (2) | beIN (2) | beIN (2) | Sky (3) | SuperSport (2) |
| Community Shield | TNT | ESPN (5) | Sportsnet (6) | Stan (7) | beIN (8) | TNT (3) | - |
| Champions League | TNT, Prime | CBS (9) | DAZN, OneSoccer (9) | Stan (9) | DAZN (9) | Premier, RTE, Virgin (9) | SuperSport (9) |
| Europa League | TNT | CBS (10) | DAZN, OneSoccer (10) | Stan (10) | DAZN (10) | Premier (10) | SuperSport (10) |
| Conference League | TNT | CBS (11) | DAZN, OneSoccer (11) | Stan (11) | DAZN (11) | Premier (11) | SuperSport (11) |
| UEFA Super Cup | TNT | CBS (12) | DAZN (12) | Stan (12) | DAZN (12) | RTE, Premier (12) | SuperSport (12) |
| Nations League | ITV, BBC (13) | FOX (5) | DAZN (6) | beIN (8) | - | RTE, Ireland's matches (14) | - |
| La Liga | Premier | ESPN (15) | TSN (15) | beIN (15) | beIN (15) | Premier (15) | SuperSport (15) |
| Copa del Rey | Premier | ESPN (16) | - | - | - | Premier (16) | - |
| Supercopa de Espana | - | ESPN (5) | - | beIN (8) | - | - | - |
| Serie A | DAZN, TNT, BBC (17) | CBS (17) | Fubo, DAZN (17) | beIN (17) | beIN (17) | DAZN, TNT (17) | SuperSport (17) |
| Coppa Italia | Premier | CBS (5) | Fubo, DAZN (6, 18) | - | - | - | - |
| Supercoppa Italiana | Premier (13) | CBS (5) | Fubo (6) | beIN (19) | - | - | - |
| Bundesliga | Sky, BBC, Prime (20) | USA (20) | DAZN, OneSoccer, Fubo (20) | beIN (20) | beIN (20) | Sky (20) | StarTimes (20) |
| DFB-Pokal | Premier (13) | - | DAZN (6) | - | - | - | - |
| DFL-Supercup | Prime (21) | USA (5) | DAZN (6) | - | - | - | - |
| Ligue 1 | - | beIN (22) | beIN (22) | beIN (19) | - | - | SuperSport (22) |
| Coupe de France | - | beIN (5) | beIN (6) | beIN (19) | - | - | - |
| Trophee des Champions | - | - | - | - | - | - | - |
| Eredivisie | Premier (13) | ESPN (5) | Sportsnet (6) | - | - | - | - |
| KNVB Beker, Johan Cruijff Schaal | - | - | - | - | - | - | - |
| Primeira Liga | - | beIN (23) | - | - | - | - | - |
| Taca de Portugal | - | beIN (5) | beIN (6) | - | - | - | - |
| MLS | - | - (Apple TV) | TSN (6) | - (Apple TV) | - (Apple TV) | - (Apple TV) | - (Apple TV) |
| NWSL | - | CBS, ESPN (24) | TSN, OneSoccer (6) | Stan (7) | - | - | - |
| NWSL Challenge Cup | - | - | - | - | - | - | - |
| Leagues Cup | - | - (Apple TV) | TSN (6) | - | - | - | - |
| U.S. Open Cup | - | - | - | - | - | - | - |
| Liga MX | - | CBS, FOX, selected matches (23) | - | - | - | - | - |
| Women's World Cup 2027 | ITV, BBC (25) | - (Netflix) | - (Netflix) | - | TVNZ (26) | RTE (27) | SABC, 25 matches (28) |
| FIFA World Cup, Club World Cup | - | - | - | - | - | - | - |

UK cells without a number keep the earlier rows and sources. The World Cup has been played (next 2030) and the next Club World Cup is in 2029. The DFB-Pokal in the US is on the DFB's own German Soccer Network streaming channel and the Coupe de France in the UK is on YouTube. ION and Prime Video also carry the NWSL in the US; `ion` matches too many unrelated names to be a pattern. The U.S. Open Cup deal with CBS ends with 2026. Ligue 1 in Australia is disputed: two guides say no broadcaster since beIN's deal ended, while beIN's own schedule of 18 December 2026 still lists it, so the row follows beIN. FA Cup rights in South Africa are named differently by different sources.

Country rows apply only when FotMob has no listing for that country, and English-speaking countries still rank after Norway, Scandinavia and the UK without a filter.

Norway has no verified row for the Community Shield, UEFA Super Cup, DFB-Pokal, Coppa Italia, Coupe de France, Club World Cup or the national super cups; Sweden and Denmark have none beyond the Premier League and the Championship. Prime Video's early Saturday match there is not a default row, because the FotMob listing names it for that match.

Numbered sources (read 23 December 2026):

1. https://www.premierleague.com/en/news/3703577/premier-league-broadcast-deals-for-2025-2028
2. https://www.efl.com/how-to-watch/broadcast-partners/
3. The42 TV guides (Ireland): https://www.the42.ie/tv-guide-weekend-sport-167-7130722-Aug2026/ (Championship, Community Shield), https://www.the42.ie/tv-guide-weekend-sport-166-7123125-Aug2026/ (Carabao Cup), https://www.the42.ie/tv-guide-weekend-sport-179-7217440-Nov2026/ (FA Cup)
4. https://www.thefa.com/-/media/thefacom-new/files/competitions/2026-27/emirates-fa-cup/emirates-fa-cup-26-27-where-to-watch---second-round-proper.ashx
5. https://en.wikipedia.org/wiki/Sports_broadcasting_contracts_in_the_United_States
6. https://en.wikipedia.org/wiki/Sports_broadcasting_contracts_in_Canada
7. https://en.wikipedia.org/wiki/Stan_(service)
8. https://en.wikipedia.org/wiki/BeIN_Sports_(Australian_TV_channel)
9. https://www.uefa.com/uefachampionsleague/news/0253-0d82037aaedd-f371c464f919-1000--where-to-watch-the-champions-league-tv-broadcast-partners-streams/
10. https://www.uefa.com/uefaeuropaleague/news/028d-1ae6d62165d6-69b17b354deb-1000--where-to-watch-the-europa-league-tv-broadcast-partners-live/
11. https://www.uefa.com/uefaconferenceleague/news/0285-18f79eae3aac-5c7eb199a66d-1000%E2%80%93where-to-watch-the-conference-league-tv-broadcast-partners-live-streams/
12. https://www.uefa.com/uefasupercup/news/02a8-2154ac408a1c-c4d889234689-1000--where-to-watch-the-uefa-super-cup-tv-broadcast-partners-live-streams/
13. https://en.wikipedia.org/wiki/Sports_broadcasting_contracts_in_the_United_Kingdom
14. https://www.the42.ie/rte-ireland-israel-broadcast-2-7167319-Sep2026/
15. https://www.fourfourtwo.com/competition/how-to-watch-la-liga-2026-27
16. https://www.athletic-club.eus/en/news/2026/12/16/where-to-watch-granada-cf-vs-athletic-club-copa-2026-27-round-of-32/
17. https://www.fourfourtwo.com/competition/watch-serie-a-2026-27
18. https://football-italia.net/coppa-italia-how-to-watch-first-round-fixtures/
19. https://www.beinsports.com/en-au/football/articles/watch-live-this-week-on-bein-sports-2026-12-18
20. https://www.fourfourtwo.com/competition/watch-bundesliga-2026-27-free
21. https://www.bundesliga.com/en/bundesliga/news/bundesliga-international-unveils-multi-layered-strategy-in-uk-and-ireland-33589
22. https://www.fourfourtwo.com/competition/watch-ligue-1-2026-27
23. https://heavy.com/sports/soccer/where-to-watch-soccer-leagues-us-2026-27/
24. https://www.sportsvideo.org/2026/01/16/nwsl-announces-2026-season-schedule-and-broadcast-details/
25. https://indiantelevision.com/television/bbc-and-itv-reveal-live-broadcast-schedule-for-womens-world-cup-2027/
26. https://www.1news.co.nz/2026/12/11/tvnz-wins-exclusive-fifa-womens-world-cup-rights/
27. https://about.rte.ie/2026/12/07/the-republic-of-ireland-are-off-to-the-fifa-womens-world-cup-2027-in-brazil-live-across-rte/
28. https://www.sportcal.com/news/sabc-secures-2026-world-cup-2027-wwc-sub-licenses-with-hollywoodbets/

Sources for Norway, Sweden, Denmark and the earlier UK rows:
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

- The country comes from the name prefix (`NO:`, `NO|`, `|NO|`, `[NO]`, `NO V SPORT 1` when the category says NO, `AU (STAN 46) |`), else the category head (`NO| NORWAY`), else the EPG id's ending (`vsportultra.no`). `SKY SPORT ...` with a UK label is Sky Sports, `VIAPLAY TV3 MAX` and `TV 3 +` in the Nordic countries are TV3 Max and TV3+, and `SKY SPORTS 1` with a UHD tag is Sky Sports UHD 1. Service prefixes such as `VIP:`, `GOLD:`, `NOW:`, `PRIME:` and `4K:` are dropped and the category decides. When name and category use the same head code, the category's meaning wins (`UK|` for Ukraine).
- Quality tags are removed, including superscript ones (`ᴴᴰ`, `ᴿᴬᵂ`, `ⱽᴵᴾ`, `³⁸⁴⁰ᴾ`, `ʰᵉᵛᶜ`). Copies of one channel in one country become one row, the best copy first (FHD, HD, RAW, UHD, plain, SD; HEVC and backup copies lower), with the number of other copies kept.
- Separator rows (`##### NORWAY #####`), empty event slots (`:Arena NO 87`, `NO EVENT STREAMING`), finished events (`End |`, `ENDED |`) and film, series, 24/7, replay, radio and kids categories are never suggested.
- Event channels (PPV/EVENT categories, or a date in the name) count only when their name or EPG names both teams, and only if a date in the name is within a day of kick-off. A broadcaster's channels for another sport (`V Sport Golf`) do not count as that broadcaster's football.

Country order is the user's order with Sweden and Denmark together right after Norway (default NO, SE, DK, GB; SE and DK share one place when ranking). Leaving `se` and `dk` out of the `countries` override stops their listings from being fetched. Each suggestion gets a likely language from its country: NO is Norwegian; SE and DK are Scandinavian; UK, US, IE, AU, NZ, ZA, Jamaica, Trinidad and English-language Canada are English. Spanish-language networks (Univision, TyC Sports, GolTV, `... Latin`), Quebec channels (RDS, TVA, Canal D), Hindi channels (Zee TV), Albania's own SuperSport and the Portuguese SuperSport Máximo are not English; `CL:` is Chile. The language filter keeps a few rows of each group beyond the usual 15: 5 for Norwegian and Scandinavian, 40 for English. With a filter on, the strongest evidence comes first (listed channel, then guide or name match, then other channels of a listed broadcaster), and channels with the same score take turns by broadcaster, so SuperSport, Sky NZ and NBC each show before any one of them fills the list. Lists longer than 15 fold behind `Show all`.

The phone remote gets the whole result for each match, with the language tag, group, reserve flag, score and filtered order of every stream, and filters on the phone in the same order as the app (8 rows, then `Show all`; its chip choice is kept in the phone's browser). The sports probe ranking window reads the language of plain search results from name, category and EPG id, tags each row and uses the app's filter choice.

### English and the feeds around it

The matcher reads typical provider labels in this order.

1. Spanish (ES) first: names with Universo, Telemundo, TUDN, Univision, UniMás, Galavisión, Deportes, Español, Spanish, Latino or ViX, and `LATIN`, Telemundo or Univision categories. These signals take priority over an English country code.
2. French Canada (FR): a Canadian channel whose category or name says FR, French, Québec, RDS, TVA, ICI or Noovo.
3. English by name or category, whatever the country label: `ENGLISH`, SuperSport (DStv rows labelled ZA, KE or NG), StarHub Hub Premier and Hub Sports (`SG:`, `MY:`), SportsMax and Flow Sports (`CRB:`), ESPN Caribbean, Willow, and categories ending in `EN` (`CA| Arena EN`).
4. The country: the countries listed above are English. `CR| CARIBBEAN WAVE` is the English-speaking Caribbean, not Costa Rica (`CR| ISLAND HAITI` stays HT).

A service prefix that is not a country (`RK:` for Roku, `NY:`, `WA:`) in a US, UK, Irish, Australian, New Zealand or Canadian category takes the category's country. A football standing in for the letter o (`SP⚽RTS`) is read as an o.

Mixed or unknown feeds keep their existing language tags.
