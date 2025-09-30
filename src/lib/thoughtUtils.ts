/**
 * Utility functions for generating rotating thought messages
 * with contextual phrases based on user input
 */

/**
 * Classify the user prompt into high-level tags
 */
export function classifyTask(q: string): Set<string> {
  const s = q.toLowerCase();

  const tags = new Set<string>();

  if (/\b(code|bug|error|stack trace|typescript|react|python|api|regex)\b/.test(s)) tags.add("code");
  if (/\bmath|equation|solve|integral|derivative|probability|stat(s)?\b/.test(s)) tags.add("math");
  if (/\bnews|latest|today|update|breaking|rumor|release\b/.test(s)) tags.add("news");
  if (/\btravel|itinerary|flight|hotel|city|restaurant|visa\b/.test(s)) tags.add("travel");
  if (/\bemail|resume|cover letter|write|rewrite|tone|summar(y|ise)|outline\b/.test(s)) tags.add("writing");
  if (/\btable|chart|plot|csv|dataset|data|visuali(s|z)e\b/.test(s)) tags.add("data");
  if (/\btranslate|translation|language|spanish|french|chinese|arabic\b/.test(s)) tags.add("translate");

  // generic "reason/research" if it looks like a topic question
  if (/\bwhy|how|compare|pros|cons|is it|should i|explain|analy(z|s)e|argument|debate\b/.test(s)) {
    tags.add("reason");
  }

  if (tags.size === 0) tags.add("generic");
  return tags;
}

/**
 * Bank of thought phrases categorized by topic
 */
export const THOUGHTS: Record<string, string[]> = {
  generic: [
    "Gathering context",
    "Organizing a clear answer",
    "Tying pieces together",
  ],
  reason: [
    "Scanning relevant angles",
    "Balancing pros and cons",
    "Structuring the argument",
  ],
  news: [
    "Checking recent updates",
    "Cross-referencing sources",
    "Verifying recency",
  ],
  writing: [
    "Outlining main points",
    "Tightening phrasing",
    "Polishing for clarity",
  ],
  code: [
    "Reproducing the issue",
    "Inspecting edge cases",
    "Drafting a minimal fix",
  ],
  math: [
    "Setting up the equations",
    "Working through the steps",
    "Checking the result",
  ],
  data: [
    "Parsing the data",
    "Spotting patterns",
    "Summarizing findings",
  ],
  travel: [
    "Comparing options",
    "Optimizing timing and cost",
    "Finalizing a short list",
  ],
  translate: [
    "Reading nuance and tone",
    "Choosing natural phrasing",
    "Proofing the result",
  ],
};

/**
 * Extract a topic snippet from the user query
 */
export function topicFromQuery(q: string): string {
  // crude but effective: take the query, strip punctuation, shorten
  const t = q.replace(/[\r\n]+/g, " ").replace(/[^\p{L}\p{N}\s\-_.:/]/gu, "");
  return t.length > 60 ? t.slice(0, 57) + "…" : t;
}

/**
 * Build the rotating thought list based on user query
 */
export function makeThoughts(q: string): string[] {
  const tags = classifyTask(q);
  const topic = topicFromQuery(q);

  // first line: templated per tag priority
  const opener =
    tags.has("reason") ? `Preparing balanced argument on ${topic}` :
    tags.has("code")   ? `Tracing the issue in ${topic}` :
    tags.has("math")   ? `Working the steps for ${topic}` :
    tags.has("news")   ? `Looking up recent updates on ${topic}` :
    tags.has("writing")? `Outlining a clear response about ${topic}` :
    `Thinking through ${topic}`;

  // gather candidates from all tags (cap duplicates)
  const bank = new Set<string>();
  tags.forEach(t => (THOUGHTS[t] || []).forEach(s => bank.add(s)));
  (THOUGHTS.generic || []).forEach(s => bank.add(s));

  const rest = Array.from(bank);
  // light shuffle
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }

  // final list: opener + 2–3 from bank
  return [opener, ...rest.slice(0, 3)];
}
