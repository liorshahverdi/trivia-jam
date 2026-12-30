import Parser from 'rss-parser';

// Publisher families, not feed counts, determine reach. Never follow article links.
// Section feeds retain stories that have already rolled off the front page.
const sections = (outlet, segment, base, names, suffix = '') =>
  names.split(' ').map((name) => [outlet, segment, base + name + suffix]);
const feeds = [
  ['BBC', 'world', 'https://feeds.bbci.co.uk/news/world/us_and_canada/rss.xml'],
  ['BBC', 'world', 'https://feeds.bbci.co.uk/news/world/rss.xml'],
  ['NPR', 'national', 'https://feeds.npr.org/1001/rss.xml'],
  ['Guardian', 'world', 'https://www.theguardian.com/us-news/rss'],
  ['Guardian', 'world', 'https://www.theguardian.com/world/rss'],
  ['NYT', 'national', 'https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml'],
  ['NYT', 'national', 'https://rss.nytimes.com/services/xml/rss/nyt/US.xml'],
  ['ABC', 'broadcast', 'https://abcnews.go.com/abcnews/topstories'],
  ['CBS', 'broadcast', 'https://www.cbsnews.com/latest/rss/main'],
  ['NBC', 'broadcast', 'https://feeds.nbcnews.com/nbcnews/public/news'],
  ['Fox', 'broadcast', 'https://moxie.foxnews.com/google-publisher/latest.xml'],
  ['PBS', 'broadcast', 'https://www.pbs.org/newshour/feeds/rss/headlines'],
  ['CNBC', 'business', 'https://www.cnbc.com/id/100003114/device/rss/rss.html'],
  ['Variety', 'culture', 'https://variety.com/feed/'],
  ['Deadline', 'culture', 'https://deadline.com/feed/'],
  ['Spaceflight Now', 'science', 'https://spaceflightnow.com/feed/'],
  ['Guardian', 'world', 'https://www.theguardian.com/science/rss'],
  ['NYT', 'national', 'https://rss.nytimes.com/services/xml/rss/nyt/Movies.xml'],
  ['Verge', 'technology', 'https://www.theverge.com/rss/index.xml'],
  ['ESPN', 'sports', 'https://www.espn.com/espn/rss/news'],
  ...sections(
    'BBC',
    'world',
    'https://feeds.bbci.co.uk/news/',
    'business technology science_and_environment entertainment_and_arts health world/asia world/europe world/latin_america',
    '/rss.xml',
  ),
  ...sections(
    'NYT',
    'national',
    'https://rss.nytimes.com/services/xml/rss/nyt/',
    'World Business Technology Science Arts Health Climate',
    '.xml',
  ),
  ...sections('NPR', 'national', 'https://feeds.npr.org/', '1003 1004 1006 1007 1008 1019', '/rss.xml'),
  ...sections(
    'CBS',
    'broadcast',
    'https://www.cbsnews.com/latest/rss/',
    'world us moneywatch technology entertainment',
  ),
  ...sections('NBC', 'broadcast', 'https://feeds.nbcnews.com/nbcnews/public/', 'world business'),
  ...sections(
    'Guardian',
    'world',
    'https://www.theguardian.com/',
    'business technology culture sport film tv-and-radio music environment',
    '/rss',
  ),
  ['ABC', 'broadcast', 'https://abcnews.go.com/abcnews/usheadlines'],
  ['CBC', 'world', 'https://www.cbc.ca/webfeed/rss/rss-world'],
  ['CBC', 'world', 'https://www.cbc.ca/webfeed/rss/rss-technology'],
  ['DW', 'world', 'https://rss.dw.com/rdf/rss-en-world'],
  ['Al Jazeera', 'world', 'https://www.aljazeera.com/xml/rss/all.xml'],
  ['Independent', 'world', 'https://www.independent.co.uk/news/world/rss'],
  ['Independent', 'world', 'https://www.independent.co.uk/news/world/americas/rss'],
  ['Sky News', 'world', 'https://feeds.skynews.com/feeds/rss/world.xml'],
  ['France 24', 'world', 'https://www.france24.com/en/rss'],
  ['Time', 'national', 'https://time.com/feed/'],
  ['LA Times', 'national', 'https://www.latimes.com/world-nation/rss2.0.xml'],
  ['Space.com', 'science', 'https://www.space.com/feeds/all'],
  ...sections(
    'CNBC',
    'business',
    'https://www.cnbc.com/id/',
    '19854910 100727362 10000664',
    '/device/rss/rss.html',
  ),
  ...sections('CBC', 'world', 'https://www.cbc.ca/webfeed/rss/rss-', 'arts business'),
  ...sections(
    'LA Times',
    'national',
    'https://www.latimes.com/',
    'entertainment-arts business science',
    '/rss2.0.xml',
  ),
  ...sections(
    'Independent',
    'world',
    'https://www.independent.co.uk/',
    'news/world/europe news/business news/science tech arts-entertainment',
    '/rss',
  ),
  ...sections('Sky News', 'world', 'https://feeds.skynews.com/feeds/rss/', 'business technology', '.xml'),
  ...sections('SCMP', 'world', 'https://www.scmp.com/rss/', '4 91', '/feed'),
  ['CNA', 'world', 'https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6311'],
  ['Euronews', 'world', 'https://www.euronews.com/rss?level=theme&name=news'],
  ['Wired', 'technology', 'https://www.wired.com/feed/rss'],
  ['Verge', 'technology', 'https://www.theverge.com/rss/tech/index.xml'],
];
const parser = new Parser();
const day = 86400000;
const stop = new Set(
  'the a an to in of for that after over before and with from about what when says how why who new live news updates this they more will his her was are has have had its into out not could than'.split(
    ' ',
  ),
);
const words = (text) =>
  new Set((text.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).filter((w) => w.length > 1 && !stop.has(w)));
const overlap = (a, b) => [...a].filter((w) => b.has(w)).length;
const similarity = (a, b) => overlap(a, b) / Math.max(1, Math.min(a.size, b.size));

export async function discover() {
  const errors = [];
  const results = await Promise.all(
    feeds.map(async ([outlet, segment, url]) => {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const feed = await parser.parseString(await response.text());
        return feed.items.slice(0, 100).flatMap((item) => {
          if (!item.title || !item.link?.startsWith('https://') || !item.isoDate) return [];
          const summary = (item.contentSnippet ?? '').slice(0, 420);
          const byline = (item.creator ?? item.author ?? '')
            .trim()
            .toLowerCase()
            .replace(/^by\s+/, '');
          const credit = `${item.creator ?? item.author ?? ''} ${summary.slice(0, 100)}`;
          const origin = /\b(Associated Press|AP)\b/.test(credit)
            ? 'AP'
            : /\bReuters\b/i.test(credit)
              ? 'Reuters'
              : /\b(AFP|Agence France-Presse)\b/.test(credit)
                ? 'AFP'
                : outlet;
          return [
            {
              outlet,
              segment,
              origin,
              byline,
              title: item.title.slice(0, 220),
              summary,
              url: item.link,
              publishedAt: item.isoDate,
            },
          ];
        });
      } catch (e) {
        errors.push(`${outlet}: ${e.message}`);
        return [];
      }
    }),
  );
  return { articles: results.flat(), errors };
}

export function rank(articles, now = new Date()) {
  const clusters = [];
  const urls = new Set();
  for (const article of articles) {
    const age = now - Date.parse(article.publishedAt);
    if (!(age >= 0 && age < 7 * day) || urls.has(article.url)) continue;
    urls.add(article.url);
    const tokens = words(article.title);
    const context = words(`${article.title} ${article.summary}`);
    const group = clusters.find((c) => {
      const shared = overlap(c.anchor, tokens);
      return shared >= 3 && (similarity(c.anchor, tokens) >= 0.42 || overlap(c.context, context) >= 6);
    });
    if (group) group.items.push(article);
    else clusters.push({ anchor: tokens, context, items: [article] });
  }
  return clusters.map(({ items }) => assess(items, now)).sort((a, b) => b.score - a.score);
}

export function assess(items, now = new Date()) {
  const articles = [];
  for (const item of items) {
    const copy = articles.find(
      (a) =>
        (item.byline && a.byline === item.byline) ||
        a.title.toLowerCase() === item.title.toLowerCase() ||
        (words(item.summary).size >= 12 &&
          words(a.summary).size >= 12 &&
          similarity(words(a.summary), words(item.summary)) > 0.85),
    );
    articles.push({ ...item, origin: copy?.origin ?? item.origin });
  }
  // A publisher with multiple feeds should not inflate the independent-origin count.
  const unique = new Map();
  for (const article of articles) {
    const current = unique.get(article.outlet);
    if (!current || current.publishedAt < article.publishedAt) unique.set(article.outlet, article);
  }
  return scoreCoverage([...unique.values()], now);
}

export const MIN_REACH = 68;
// Smaller clusters need stronger mainstream reach. More outlets cannot compensate for a single wire.
export function hasReach({ outlets, origins, segments, mainstream, score }) {
  if (segments < 2 || mainstream < 2 || score < MIN_REACH) return false;
  if (mainstream >= 3) return outlets >= 3 && origins >= 2;
  return origins >= 3 && outlets >= (segments >= 3 ? 4 : 5);
}

// Also used for editor-curated clusters enriched with independent web reporting.
export function scoreCoverage(articles, now = new Date()) {
  const count = (key) => new Set(articles.map((a) => a[key])).size;
  const outlets = count('outlet'),
    origins = count('origin'),
    segments = count('segment');
  const mainstream = new Set(
    articles.filter((a) => ['national', 'broadcast', 'world'].includes(a.segment)).map((a) => a.outlet),
  ).size;
  const dates = articles.map((a) => Date.parse(a.publishedAt));
  const latest = Math.max(...dates);
  // Coverage proxy only: do not pretend we measured searches or audience size.
  const score = Math.round(
    Math.min(30, origins * 9) +
      Math.min(30, mainstream * 10) +
      Math.min(15, segments * 6) +
      Math.min(15, outlets * 3) +
      Math.min(5, ((latest - Math.min(...dates)) / day) * 2.5) +
      5 * (1 - (now - latest) / (7 * day)),
  );
  const eligible = hasReach({ outlets, origins, segments, mainstream, score });
  return { score, eligible, outlets, origins, segments, mainstream, articles };
}
