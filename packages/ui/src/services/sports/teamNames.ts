// Team-name folding and phrase matching for sports stream search and TV listings.
// Separate from teamChannelMatcher on purpose: team links keep their old behaviour.

const SPECIAL_FOLDS: Record<string, string> = {
  ø: 'o', Ø: 'o', æ: 'ae', Æ: 'ae', œ: 'oe', Œ: 'oe', ß: 'ss', đ: 'd', Đ: 'd', ł: 'l', Ł: 'l', ı: 'i', þ: 'th',
};

/** Lowercase, strip diacritics (Vålerenga -> valerenga, Bodø -> bodo), "&" -> "and", separators -> spaces. */
export function foldName(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .replace(/[øØæÆœŒßđĐłŁıþ]/g, (c) => SPECIAL_FOLDS[c] ?? c)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\+/g, ' plus ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Club suffixes and prefixes that are dropped to get the name people actually say.
const DROP_WORDS = new Set(['fc', 'afc', 'cf', 'sc', 'ac', 'as', 'ssc', 'cfc', 'fk', 'sk', 'bk', 'il', 'if', 'the']);
const GENERIC_SINGLE = new Set([
  'united', 'city', 'town', 'county', 'athletic', 'rovers', 'wanderers', 'albion', 'real', 'sporting', 'club',
  'inter', 'olympique', 'racing', 'dynamo', 'borussia', 'young', 'boys', 'stade', 'saint', 'st', 'west', 'north',
  'south', 'east', 'new', 'fc', 'afc', 'and', 'de', 'la', 'le', 'of', 'forest', 'park', 'green', 'sports', 'sport',
]);

// Common short forms used by EPGs and channel names (folded keys).
const CLUB_ALIASES: Record<string, string[]> = {
  'manchester city': ['man city'],
  'manchester united': ['man utd', 'man united'],
  'tottenham hotspur': ['spurs', 'tottenham'],
  'wolverhampton wanderers': ['wolves', 'wolverhampton'],
  'brighton and hove albion': ['brighton'],
  'west ham united': ['west ham'],
  'newcastle united': ['newcastle'],
  'nottingham forest': ['nottm forest', 'nott m forest', 'notts forest'],
  'leeds united': ['leeds'],
  'leicester city': ['leicester'],
  'sheffield united': ['sheff utd', 'sheffield utd'],
  'sheffield wednesday': ['sheff wed', 'sheffield wed'],
  'west bromwich albion': ['west brom', 'wba'],
  'queens park rangers': ['qpr'],
  'afc bournemouth': ['bournemouth'],
  'ipswich town': ['ipswich'],
  'hull city': ['hull'],
  'swansea city': ['swansea'],
  'stoke city': ['stoke'],
  'derby county': ['derby'],
  'coventry city': ['coventry'],
  'preston north end': ['preston'],
  'crystal palace': ['palace'],
  'paris saint germain': ['psg', 'paris sg', 'paris st germain'],
  'bayern munich': ['bayern', 'bayern munchen', 'fc bayern'],
  'internazionale': ['inter', 'inter milan', 'inter milano'],
  'atletico madrid': ['atletico', 'atleti', 'atletico de madrid'],
  'athletic club': ['athletic bilbao', 'bilbao'],
  'borussia dortmund': ['dortmund', 'bvb'],
  'borussia monchengladbach': ['gladbach', 'monchengladbach'],
  'bayer leverkusen': ['leverkusen'],
  'rb leipzig': ['leipzig'],
  'bodo glimt': ['bodo glimt', 'glimt'],
  'fk bodo glimt': ['bodo glimt', 'glimt'],
  'valerenga': ['valerenga', 'vif'],
  'rosenborg': ['rbk'],
  'olympique lyonnais': ['lyon'],
  'olympique marseille': ['marseille', 'om'],
  'as roma': ['roma'],
  'ac milan': ['milan'],
  'ssc napoli': ['napoli'],
};

/** Folded names a team can appear as: full name, ESPN short name, club short forms. */
export function teamAliases(name: string, shortName?: string): string[] {
  const out = new Set<string>();
  // "Utd" is "United"; both spellings are given back below.
  const full = foldName(name).replace(/\butd\b/g, 'united');
  if (!full) return [];
  out.add(full);
  const words = full.split(' ');
  // Numbers go too: "1 fc koln" -> "koln", "1 fc heidenheim 1846" -> "heidenheim".
  const core = words.filter((w) => !DROP_WORDS.has(w) && !/^\d+$/.test(w)).join(' ');
  // A single shared word is not a name of its own ("Paris FC" is not "paris").
  const ambiguous = !core.includes(' ') && (SHARED_CITIES.has(core) || GENERIC_SINGLE.has(core));
  if (core && core !== full && !ambiguous) out.add(core);
  for (const key of [full, core]) for (const a of CLUB_ALIASES[key] || []) out.add(a);
  const short = foldName(shortName);
  if (short && short.length >= 4 && !GENERIC_SINGLE.has(short) && !SHARED_CITIES.has(short)) out.add(short);
  // First word as a fallback ("Ipswich Town" -> "ipswich"), unless it is generic or a shared city.
  const first = core.split(' ')[0];
  if (core.includes(' ') && first.length >= 4 && !GENERIC_SINGLE.has(first) && !SHARED_CITIES.has(first)) out.add(first);
  for (const a of [...out]) {
    out.add(a.replace(/\bunited\b/g, 'utd'));
    out.add(a.replace(/\butd\b/g, 'united'));
  }
  return [...out].filter((a) => a.length >= 3);
}

// Cities whose name means this club once the opponent is named too ("Blackburn v Birmingham").
// Bristol, Sheffield, Manchester, Dundee, Oxford and Cambridge stay out: two of their clubs can meet the same opponent.
const PAIRED_CITIES: Record<string, string> = { 'birmingham city': 'birmingham', 'nottingham forest': 'nottingham' };

/** Aliases for a text that must name both teams; never use them for one team alone. */
export function pairAliases(name: string, shortName?: string): string[] {
  const out = teamAliases(name, shortName);
  const city = out.map((a) => PAIRED_CITIES[a]).find(Boolean);
  return city ? [...out, city] : out;
}

// First words that belong to more than one club, so they never stand alone.
const SHARED_CITIES = new Set([
  'manchester', 'sheffield', 'bristol', 'birmingham', 'nottingham', 'notts', 'milton', 'oxford', 'cambridge',
  'paris', 'madrid', 'milan', 'rome', 'roma', 'lisbon', 'london', 'glasgow', 'liverpool', 'red', 'bayer',
  'eintracht', 'hertha', 'union', 'atletico', 'deportivo', 'dinamo', 'newcastle', 'preston', 'queens', 'aston',
  'crystal', 'leyton', 'forest', 'port', 'swansea', 'stoke', 'hull', 'derby', 'coventry', 'west', 'tottenham',
  'dundee', 'melbourne', 'sydney', 'western', 'buenos', 'sao', 'rio', 'san', 'santa',
]);

// Words that make a different side of the same club ("Manchester United Women", "Brann U19").
const SIDE_WORDS: Record<string, string> = {
  women: 'women', womens: 'women', w: 'women', wfc: 'women', ladies: 'women', frauen: 'women', femenino: 'women',
  kvinner: 'women', dam: 'women', u17: 'u17', u18: 'u18', u19: 'u19', u20: 'u20', u21: 'u21', u23: 'u23',
  ii: 'ii', reserves: 'reserves', youth: 'youth', academy: 'youth',
};

const CLUB_SUFFIXES = new Set(['city', 'united', 'utd', 'town', 'county', 'rovers', 'wanderers', 'athletic', 'albion', 'forest', 'fc', 'afc']);

function sideOf(folded: string): string {
  return folded.split(' ').map((w) => SIDE_WORDS[w]).filter(Boolean).sort().join(' ');
}

/** Whole-phrase match on folded text: "man city" never matches "man city women" mid-word, "inter" never "international". */
export function containsPhrase(foldedText: string, foldedPhrase: string): boolean {
  if (!foldedText || !foldedPhrase) return false;
  return ` ${foldedText} `.includes(` ${foldedPhrase} `);
}

/** Longest alias named in the text, skipping mentions of another side ("... Women") the alias does not name. */
export function textMentionsTeam(foldedText: string, aliases: string[]): string | null {
  let best: string | null = null;
  const text = ` ${foldedText} `;
  for (const a of aliases) {
    if (best && a.length <= best.length) continue;
    const needle = ` ${a} `;
    const ownSide = sideOf(a) !== '';
    for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + 1)) {
      // "swansea" in "swansea city women" is the women's side too: look past the rest of the club name.
      const next = text.slice(i + needle.length).split(' ').find((w) => !CLUB_SUFFIXES.has(w)) ?? '';
      if (ownSide || !SIDE_WORDS[next]) {
        best = a;
        break;
      }
    }
  }
  return best;
}

/** True when two team names refer to the same club ("Ipswich Town" / "Ipswich", "Atlético Madrid" / "Atletico"). */
export function sameTeam(a: string, b: string, aShort?: string, bShort?: string): boolean {
  const fa = foldName(a);
  const fb = foldName(b);
  if (!fa || !fb) return false;
  if (fa === fb) return true;
  if (sideOf(fa) !== sideOf(fb)) return false;
  const aa = teamAliases(a, aShort);
  const ba = teamAliases(b, bShort);
  if (aa.some((x) => ba.includes(x))) return true;
  // Containment only for multi-word names ("brighton and hove albion" in "... albion fc").
  return textMentionsTeam(fa, ba.filter((x) => x.includes(' '))) !== null
    || textMentionsTeam(fb, aa.filter((x) => x.includes(' '))) !== null;
}

/** SQL LIKE patterns for an alias that also hit accented spellings (vowels become "_"). */
export function likePatternsFor(alias: string): string[] {
  const loose = alias.replace(/[aeiouy]/g, '_').replace(/\s+/g, '%');
  const plain = alias.replace(/\s+/g, '%');
  return [...new Set([`%${plain}%`, `%${loose}%`])];
}
