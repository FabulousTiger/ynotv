# Football guide

`packages/ui/src/services/sports/footballGuide.ts` names the match on main sports channels when the provider's EPG is missing or only says "Sunday Football". The provider EPG stays first; the guide is a fallback signal for ranking.

## Sources

| Source | Endpoint | Channels | Permission |
|---|---|---|---|
| `virgin` | `staticqbr-prod-gb.gnp.cloud.virgintvgo.virginmedia.com/eng/web/epg-service-lite/gb/en/events/segments/<YYYYMMDDHH>0000` (6-hour segments, UTC) | Sky Sports (Main Event, PL, Football, Mix, +, Action, Cricket, Golf, F1), TNT Sports 1-4, Premier Sports 1-2 | No robots.txt on the host (404), so nothing is disallowed. Public, unauthenticated JSON that the Virgin TV Go web guide uses. |
| `allente-no/se/dk` | `www.allente.<cc>/api/epg/refetch-epg-data?Start=<YYYY-MM-DD>` (one UTC day, all channels) | V sport (PL 1-4, 1-3, +, Ultra, Live 1-5), TV 2 Sport NO, TV3+ NO, Eurosport NO; V sport SE (also Ultra, Live 1-5), Viaplay Sport, TV4 Sport, TV4 Fotboll; TV 2 Sport DK, TV3 Sport, TV3+, TV3 Max, See, Viaplay Sport News, V sport Ultra and Live 1-5 DK | robots.txt allows `/api/` for all agents (it only blocks account and shop pages). |
| Sky (`awk.epgsky.com`) | not used | | www.sky.com robots.txt disallows `/tv-guide/*`, and the API host does not serve a robots.txt (403). Virgin covers the same UK channels. |

The terms of use of Virgin and Allente were not reviewed line by line. Both endpoints are the public guides' own data feeds.

## Behaviour

- Channel mapping: guide id first (case, `@HD`, `sports/sport` and `premiere/premier` folded, so `tntsport1.uk` = `TNTSports1.uk`), then the channel name with its country (`UK: SKY SPORT PLUS`). A name without a country only maps when it is unique, or the same feed in every country (V sport Ultra), and its guide id is not from another country.
- A programme matches a fixture when it names both teams (title, or Virgin's episode name such as "Hull City v Liverpool"). A title with only the competition (`EFL Championship`) matches nothing.
- Live: on air at kick-off (starts at most 15 minutes after it, runs at least 45 minutes past it), no replay, highlights or studio words, and Virgin's own `isLive` flag set. Later airings are returned with `live: false`.
- Requests: only the sources of configured channels. Each chunk is cached for 6 hours (memory and localStorage), a failed one for 20 minutes, with a 12-second timeout. Every source fails on its own and silently.

## Channel names before kick-off

Providers often put the match in the name of an event channel only shortly before kick-off. `kickoffChannelRefresh.ts` runs after the 10-minute auto-refresh check: when a match in a chosen football league starts within 60 minutes, it reads the live channel list of each Xtream source (one request) and updates `channels.name` of the channels that already exist. Nothing else is written; new and dropped channels wait for the next normal sync.

- At most once per source per 2 hours (failed attempts count, also across restarts), and not within 60 minutes of a normal sync. Skipped when the global refresh interval or the source's own is 0.
- It does not start during a sync. Nothing is written when a sync started since the check began, when the source was deleted, disabled, set to manual refresh or got another address or login meanwhile, or when the reply is empty or has one row the native sync would reject. A sync or a source edit that starts during the write waits for it.
- A numeric channel id above 2^53 - 1 also rejects the reply, because JavaScript rounds it. The log only names the kind of failure, never the source, its address or the error text.
- The kick-off times come from the sports section's cached matches, else from ESPN's all-football schedule for the day (one request an hour at most, failures and restarts included). Only matches with ESPN's status `STATUS_SCHEDULED` count, so postponed ones do not.
