// Rank already puts broad stories first. Retain one representative per event;
// never merge the articles or transfer coverage from a related story.
const noise = new Set(
  'the and but for are has had now his her its their was who how why out off our not new old one two first last all may can been about after again against also amid before could from have into more news over says said than that their this under what when where while will with world year today week told report live latest updates president government united states international monday tuesday wednesday thursday friday saturday sunday'.split(
    ' ',
  ),
);
function terms(text) {
  const words =
    text
      .toLowerCase()
      .replace(/\bdonald trump\b/g, 'trump')
      .replace(/\b(united states|white house|prime minister)\b/g, (s) => s.replace(' ', ''))
      .match(/[\p{L}\d]{3,}/gu) ?? [];
  return new Set(words.filter((w) => !noise.has(w)).map((w) => w.replace(/^(.{4,}[^s])s$/, '$1')));
}

function signature(articles) {
  const counts = new Map();
  const titles = terms(articles[0].title);
  for (const { title, summary } of articles) {
    for (const word of terms(`${title} ${summary}`)) counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  // Context is useful for aliases and follow-up headlines, not isolated mentions.
  return [...counts]
    .filter(([, n]) => n >= Math.max(2, Math.ceil(articles.length * 0.4)))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([word]) => ({ word, headline: titles.has(word) }));
}

function sameEvent(a, b) {
  const shared = a.filter((t) => b.some((other) => other.word === t.word));
  const left = shared.filter((t) => t.headline);
  const right = b.filter((t) => t.headline && shared.some((other) => other.word === t.word));
  return (
    left.length > 0 &&
    right.length > 0 &&
    (shared.length >= 4 || (shared.length >= 3 && left.length + right.length >= 3))
  );
}

export function distinctLeads(clusters, existing, trace) {
  const signatures = existing.map(signature);
  const leads = [];
  let grouped = 0;
  for (const cluster of clusters) {
    const key = signature(cluster.articles);
    if (signatures.some((prior) => sameEvent(key, prior))) {
      grouped++;
      continue;
    }
    leads.push(cluster);
    signatures.push(key);
  }
  trace.push({ role: 'diversity', available: clusters.length, grouped, distinct: leads.length });
  return leads.slice(0, 40);
}
