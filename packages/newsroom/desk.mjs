import { z } from 'zod';
import { candidate, instructions } from './editor.mjs';
import { assess } from './scout.mjs';
import { distinctLeads } from './diversity.mjs';
import { rateAudience, revisionPrompt } from './audience.mjs';
import { draftSchema, previewSchema, ROLLING_LIMIT } from './schema.mjs';
import { validateStaticCurrentEventQuestion } from '../tools/src/current-events-static.ts';

function draftProblem(value, cluster, now) {
  const parsed = draftSchema.safeParse(value);
  if (!parsed.success)
    return parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ')
      .slice(0, 300);
  const draft = parsed.data;
  if (
    /\b(what date|which date|what day|which day|what month|which month|when (?:will|is|are))\b/i.test(
      draft.question,
    )
  )
    return 'Ask about the development itself, not a calendar date';
  // Two title-cased names alongside two plain lowercase phrases are a conspicuous giveaway.
  const names = draft.options.filter((o) => /^\p{Lu}\p{Ll}+ (?:\p{Lu}\p{Ll}+ ?)+$/u.test(o));
  if (names.length === 2 && draft.options.filter((o) => /^\p{Ll}/u.test(o)).length === 2)
    return 'Use parallel answer types and matching capitalization, not names mixed with ordinary objects';
  // Source meaning is checked later by the blind reviewer, audience desk and chief.
  const source = cluster.articles[0];
  const check = validateStaticCurrentEventQuestion(
    {
      ...draft,
      category: 'current-events',
      id: 'current-events-dynamic-candidate',
      sourceUrl: source.url,
      publishedAt: source.publishedAt,
    },
    now,
    7,
  );
  return check.valid ? null : check.reason;
}

const assignment = `You are the assignment editor for a US weekly news quiz. Rank major widely retold developments, not interesting trivia. Prioritize US and world affairs, courts, public policy, the economy and science. Prefer stories affecting many people. Select just ONE angle per event, including all reactions, aftermath, analysis and political responses. Balance domestic and international news with science, business, culture and technology. Avoid gossip and niche updates. Investigate promising three- and four-outlet leads too: search may find additional outlets. Fill capacity when enough suitable leads exist. Include neutral reporting on elections, government, diplomacy, sanctions and international conflicts. Exclude graphic violence, human tragedy, partisan arguments and speculation. Favor developments someone who skimmed the news would recognize. Pick up to capacity from leads. For each, issue a search query of 3 to 5 distinctive keywords for our rolling news index. Return {"assignments":[{"id":0,"query":"keywords"}]}. An empty list is fine.`;
const research = `You are the reporting desk. Read the search results. Return only the zero-based indices of reports about the SAME specific development as the lead, with one report per outlet. Exclude unrelated events, speculation, conflicting facts, corrections superseding the story and syndicated duplicates. Identify the central change independently reported by multiple sources, not a side detail. The development field must be one short sentence (under 200 characters). Select two or three short phrases central to what changed that a quiz could ask for. Copy each phrase verbatim from the reports (a noun or name, NOT a full sentence). Include every qualifying independent outlet up to 16. Three are sufficient for a prominent story. Return {"sources":[0,1,2],"development":"what changed","answerPhrases":["exact phrase","another exact phrase"]} or reject.`;
const chief = `As final editor, select a varied, news-first weekly edition. Verify question, answer AND explanation against the supporting excerpts. Reject anything unsupported, misleading, stale, insensitive or ambiguous. Require direct recall of the main development rather than jokes, nicknames, incidental numbers or background trivia. Keep humor in the reveal only when appropriate. Avoid duplicate events and heavy repetition of people. Prefer major US and international news over sports and entertainment. Return {"keep":[zero-based indices in priority order]} with at most ${ROLLING_LIMIT} entries. Keep every distinct suitable story; never pad. Reject incidental dates, minor technical details, and giveaways such as people mixed with objects. Empty is allowed.`;
const index = z.number().int().nonnegative();
const plan = z.object({
  assignments: z.array(z.object({ id: index, query: z.string().trim().min(2).max(120) })).max(20),
});
const evidence = z.object({
  sources: z.array(index).min(3).max(16),
  development: z.string().trim().min(4).max(1000),
  answerPhrases: z.array(z.string().trim().min(2).max(100)).max(5).default([]),
});
const selection = z.object({ keep: z.array(index).max(ROLLING_LIMIT) });
const excerpt = ({ title, summary, outlet, origin, publishedAt }) => ({
  title,
  summary,
  outlet,
  origin,
  publishedAt,
});

// The model can search the ingested feed corpus, not issue arbitrary network requests.
function search(query, lead, articles) {
  const terms = new Set(query.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []);
  const matches = articles
    .map((a) => {
      const words = new Set(`${a.title} ${a.summary}`.toLowerCase().match(/[\p{L}\d]+/gu));
      return { a, hits: [...terms].filter((t) => words.has(t)).length };
    })
    .filter((m) => m.hits >= 2)
    .sort((a, b) => b.hits - a.hits);
  return [...new Map([...lead.articles, ...matches.map((m) => m.a)].map((a) => [a.url, a])).values()].slice(
    0,
    24,
  );
}

export async function runDesk({ clusters, articles, ask, limit, now = new Date(), prior = [], live = [] }) {
  if (!Number.isInteger(limit) || limit < 6 || limit > 60)
    throw new Error('Set a per-run budget of 6–60 calls');
  const today = now.toISOString().slice(0, 10);
  const trace = [],
    rejected = [];
  const byUrl = new Map(articles.map((a) => [a.url, a]));
  const seen = new Set(live.map((i) => i.sourceUrl));
  const pool = [];
  for (const item of prior) {
    const age = Date.parse(today) - Date.parse(item.draft.eventDate);
    if (age < 0 || age >= 7 * 86400000 || item.coverage.some((a) => seen.has(a.url))) continue;
    // Recheck cached excerpts against today's feed, not just the original URL.
    if (
      !item.reviewEvidence ||
      !item.coverage.every((a, index) => {
        const report = byUrl.get(a.url);
        if (!report || report.outlet !== a.outlet) return false;
        if (!a.supportsDetail) return true;
        return item.reviewEvidence.some(
          ({ index: cited, evidence }) =>
            cited === index && (report.title.includes(evidence) || report.summary.includes(evidence)),
        );
      })
    )
      continue;
    const refreshed = assess(
      item.coverage.map((a) => byUrl.get(a.url)),
      now,
    );
    const problem = refreshed.eligible
      ? draftProblem(item.draft, refreshed, now)
      : 'Insufficient current coverage';
    if (problem) {
      rejected.push({ story: item.draft.story, reason: problem });
      continue;
    }
    const coverage = item.coverage.map((a) => ({
      ...a,
      origin: refreshed.articles.find((r) => r.url === a.url).origin,
    }));
    if (new Set(coverage.filter((a) => a.supportsDetail).map((a) => a.origin)).size < 2) continue;
    pool.push({ ...item, coverage, score: refreshed.score });
    for (const a of item.coverage) seen.add(a.url);
  }
  const leads = distinctLeads(
    clusters.filter((c) => c.outlets >= 3 && !c.articles.some((a) => seen.has(a.url))),
    pool.map((item) => item.coverage.map((a) => byUrl.get(a.url))),
    trace,
  );
  let calls = 0;
  const call = async (role, task, data) => {
    if (calls >= limit) throw new Error('Editorial budget exhausted');
    const request = (prompt) => {
      trace.push({ role, call: ++calls });
      return ask(`${instructions} ${prompt}`, data);
    };
    let result;
    try {
      result = await request(task);
    } catch (error) {
      // Retry syntax only, never a veto or transport error. Reserve a full story and final review.
      if (role !== 'assign' || error.message !== 'Malformed model response' || limit - calls < 6) throw error;
      result = await request(`${task} Previous output was invalid JSON. Use at most three assignments.`);
    }
    if (!result.reject) return result;
    const reason = String(result.reject).slice(0, 250);
    if (role === 'audience') {
      rejected.push({ story: role, reason });
      return { scores: [] };
    }
    if (role !== 'assign' && role !== 'chief') throw new Error(reason);
    rejected.push({ story: role, reason });
    return role === 'assign' ? { assignments: [] } : { keep: [] };
  };
  const reserve = limit >= 24 ? 5 : 0;
  const capacity = Math.floor((limit - 3 - reserve) / 3);
  const assignments = leads.length
    ? plan.parse(
        await call('assign', assignment, {
          today,
          capacity,
          existing: pool.map((i) => i.draft.story),
          leads: leads.map((c, id) => ({
            id,
            outlets: c.outlets,
            score: c.score,
            headlines: c.articles.slice(0, 3).map((a) => a.title),
          })),
        }),
      ).assignments
    : [];
  const attempted = new Set();
  for (const { id, query } of assignments) {
    if (attempted.size >= capacity || calls + 5 > limit) break;
    const lead = leads[id];
    if (!lead || attempted.has(id) || lead.articles.some((a) => seen.has(a.url))) continue;
    attempted.add(id);
    const results = search(query, lead, articles);
    trace.push({ role: 'search', query, matches: results.length, lead: lead.articles[0].title });
    try {
      const found = evidence.parse(
        await call('research', research, {
          today,
          lead: lead.articles[0].title,
          results: results.map((a, index) => ({ index, ...excerpt(a) })),
        }),
      );
      const refs = [...new Set(found.sources)].map((i) => results[i]);
      if (
        refs.some((a) => !a || seen.has(a.url)) ||
        !refs.some((a) => lead.articles.some((source) => source.url === a.url))
      )
        throw new Error('Invalid or repeated source selection');
      const cluster = assess(refs, now);
      const item = await candidate(
        cluster,
        async (task, data) => {
          if (data.draft) return call('verify', task, data);
          const phrases = found.answerPhrases.filter((p) =>
            cluster.articles.some((a) =>
              [a.title, a.summary].some((text) => text.toLowerCase().includes(p.toLowerCase())),
            ),
          );
          const assignment = { ...data, verifiedPhrases: phrases };
          let draft = await call('write', task, assignment);
          const reason = draftProblem(draft, cluster, now);
          if (!reason) return draft;
          if (limit - calls < 4 || /volatile|article is too old/.test(reason)) throw new Error(reason);
          trace.push({ role: 'revise', reason });
          draft = await call(
            'rewrite',
            `${task} Correct the specified flaw in the previous attempt. Return the entire corrected object.`,
            { ...assignment, previous: draft, correction: reason },
          );
          const remaining = draftProblem(draft, cluster, now);
          if (remaining) throw new Error(remaining);
          return draft;
        },
        now,
        found.development,
      );
      pool.push(item);
      for (const a of item.coverage) seen.add(a.url);
    } catch (error) {
      if (/^Model HTTP|^Local model|^Editorial budget|^fetch failed/.test(error.message)) throw error;
      rejected.push({ story: lead.articles[0].title, reason: error.message });
    }
  }
  if (!pool.length) return { pack: [], calls, trace, rejected };
  const ratings = await rateAudience(pool, call, today, trace);
  const rewrites = [];
  for (const rating of ratings.filter((r) => r.revisable).sort((a, b) => b.total - a.total)) {
    // Leave one batched re-score and the final editorial call. Never re-use the old key or evidence.
    if (calls + 4 > limit || rewrites.length >= 3) break;
    const original = pool[rating.id];
    const cluster = assess(
      original.coverage.map((a) => byUrl.get(a.url)),
      now,
    );
    try {
      const revised = await candidate(
        cluster,
        async (task, data) => {
          if (data.draft) return call('verify', task, data);
          const draft = await call('audience-rewrite', `${task} ${revisionPrompt(rating)}`, {
            ...data,
            previous: original.draft,
          });
          const problem = draftProblem(draft, cluster, now);
          if (problem) throw new Error(problem);
          return draft;
        },
        now,
        original.draft.story,
      );
      rewrites.push({ id: rating.id, revised });
    } catch (error) {
      if (/^Model HTTP|^Local model|^Editorial budget|^fetch failed/.test(error.message)) throw error;
      rating.issues.push(`rewrite: ${error.message.slice(0, 160)}`);
    }
  }
  if (rewrites.length) {
    const rescored = await rateAudience(
      rewrites.map((r) => r.revised),
      call,
      today,
      trace,
    );
    rewrites.forEach(({ id, revised }, i) => {
      ratings[id] = rescored[i];
      pool[id] = revised;
    });
  }
  const candidates = pool.map(({ draft, coverage, score }, id) => ({
    id,
    draft,
    score,
    reports: coverage
      .filter((a) => a.supportsDetail)
      .slice(0, 4)
      .map((a) => excerpt(byUrl.get(a.url))),
  }));
  const approved = candidates.filter(({ id, draft }) => {
    const failed = ratings[id].issues;
    if (failed.length) rejected.push({ story: draft.story, reason: `Audience: ${failed.join(', ')}` });
    return !failed.length;
  });
  if (!approved.length) return { pack: [], calls, trace, rejected };
  const { keep } = selection.parse(
    await call('chief', chief, { today, candidates: approved.map((c, id) => ({ ...c, id })) }),
  );
  if (keep.some((i) => !approved[i])) throw new Error('Editor selected unapproved candidate');
  const selected = new Set(keep.map((i) => approved[i].id));
  approved.forEach(({ draft, id }) => {
    if (!selected.has(id)) rejected.push({ story: draft.story, reason: 'Not selected by final editor' });
  });
  const pack = [...selected].map((i) => ({ ...pool[i], audienceApproved: true }));
  if (pack.length) previewSchema.parse(pack);
  return { pack, calls, trace, rejected };
}
