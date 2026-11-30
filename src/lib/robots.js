// Reads a robots.txt file and says whether it blocks Google from the whole site.
// Google follows its own group if there is one, otherwise the "*" group.

const MAX_TEXT = 50_000;
const MAX_LINES = 1000;

export function blocksWholeSite(text) {
  if (typeof text !== 'string' || !text) return false;
  const groups = [];
  let current = null;
  for (const raw of text.slice(0, MAX_TEXT).split(/\r?\n/, MAX_LINES)) {
    const line = raw.replace(/#.*/, '').trim();
    const colon = line.indexOf(':');
    if (colon < 1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      // a user-agent line after rules starts a new group
      if (!current || current.rules.length) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
    } else if ((key === 'disallow' || key === 'allow') && current) {
      current.rules.push({ key, value });
    }
  }
  const group = groups.find((g) => g.agents.includes('googlebot')) || groups.find((g) => g.agents.includes('*'));
  if (!group) return false;
  // only a plain "Disallow: /" with no allow rules counts, so we never guess
  const blocksAll = group.rules.some((r) => r.key === 'disallow' && r.value === '/');
  const allowsSome = group.rules.some((r) => r.key === 'allow' && r.value !== '');
  return blocksAll && !allowsSome;
}
