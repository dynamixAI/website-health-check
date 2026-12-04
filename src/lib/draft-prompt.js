// Builds the outreach-email prompt, shared by every AI provider so the draft reads
// the same whichever model answers. Pure: no network, no keys. The model is told to
// write only from the findings we pass it, and never to invent a problem.

// different ways to open, so the emails don't all read off one template
export const OPENERS = [
  'you came across them while looking through {plural} around {town}',
  'you clicked onto their website while looking at {plural} in {town}',
  'someone in {town} searching for a {type} would land on their site',
  'you were checking out {plural} in {town} and spotted theirs',
];

// OSM category tags into natural words (singular)
const TYPE_WORDS = {
  pet: 'pet shop', fast_food: 'takeaway', bar: 'bar', pub: 'pub', cafe: 'café',
  restaurant: 'restaurant', hairdresser: 'hairdresser', beauty: 'salon', car_repair: 'garage',
  car: 'car dealer', bakery: 'bakery', butcher: 'butcher', dentist: 'dental practice',
  doctors: 'GP surgery', clinic: 'clinic', pharmacy: 'pharmacy', optician: 'optician',
  podiatrist: 'podiatrist', estate_agent: 'estate agent', florist: 'florist',
  cleaning: 'cleaning company', electrician: 'electrician', plumber: 'plumber',
  hotel: 'hotel', guest_house: 'guest house', childcare: 'nursery', laundry: 'launderette',
  flooring: 'flooring company', jewelry: 'jeweller', hardware: 'hardware shop',
  convenience: 'shop', doityourself: 'DIY shop', veterinary: 'vet',
};

// vague OSM tags that don't name a trade; fall back to a neutral word
const VAGUE = new Set(['foundation', 'ngo', 'association', 'company', 'office', 'general', 'yes', 'commercial', 'retail', 'charity']);

// a readable singular noun for an OSM category
export function typeWord(kind) {
  if (!kind || VAGUE.has(kind)) return 'local business';
  return TYPE_WORDS[kind] || kind.replace(/_/g, ' ');
}

// simple English plural
export function plural(word) {
  if (/[^aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|ch|sh)$/i.test(word)) return `${word}es`;
  return `${word}s`;
}

// the voice to match: casual, specific, like a helpful local dropping a line.
// the last two lines show both the light way out and the opt-out, in that voice.
const EXAMPLE = `Subject: quick one about the Daley Plumbing site
Hi,
I was looking through plumbers around Bolton and clicked onto your site. Right now the homepage isn't loading, it's throwing a server error instead of your page. Anyone who finds you and taps the link hits a dead end and probably rings the next plumber instead.
I'm Pius, I build and look after websites for small businesses round here, and this is usually a quick fix. Happy to take a look and tell you what's up, no charge.
If it's already sorted, just ignore me. And if you'd rather I didn't email again, say the word and I'll leave you be.
Pius, DynamixAI`;

// the outreach prompt, grounded in verified facts only
export function buildPrompt(lead, { town = '', sender = 'Pius', angle } = {}) {
  const problems = lead.findings && lead.findings.length
    ? lead.findings.map((f) => `- ${f.title || f}`).join('\n')
    : `- ${lead.reason}`;
  const type = typeWord(lead.kind);
  const where = town || 'their town';
  const opener = (angle || OPENERS[Math.floor(Math.random() * OPENERS.length)])
    .replace('{plural}', plural(type)).replace('{type}', type).replace(/\{town\}/g, where);
  return `You write short, warm cold outreach emails for ${sender}, who builds and looks after websites for small UK businesses under the name DynamixAI. They go to owners who have never heard of ${sender}. The goal is a friendly reply, not a hard sell.

Match the VOICE of this example: casual and friendly, like a helpful local dropping someone a line. Use contractions. Short, plain sentences. Do not copy its words or its business, write fresh for the business under FACTS:
---
${EXAMPLE}
---

Shape to follow:
1. Open on this angle, made specific and real: ${opener}. Never generic flattery, never a time of day.
2. Say plainly what is wrong (only the problems under FACTS) and what it means for them in everyday words, people hit it and go elsewhere. Say it in your own words; do not use the phrase "quietly costs".
3. One short line: ${sender} builds and looks after small-business sites locally, usually a quick fix.
4. A light offer: take a quick look and tell them what is up, free, just reply. Never ask for a meeting or a call.
5. A light way out: if it is already in hand, no need to reply. Vary how you word this.
6. A one-line opt-out, kept separate from step 5: tell them that if they would rather not be contacted again, they can just reply saying so and ${sender} will not email them again. Warm and brief, and word it differently each time.

Rules:
- British English and spelling. Warm and human, never salesy. No buzzwords, no "I hope this finds you", no stock phrases.
- 70 to 110 words. Make it read hand-written; vary your wording and the subject line. Never invent a problem, a figure, or a client.
- The opt-out line from step 6 must always be there, near the end, before the sign-off.
- Output only the email. Subject line first on its own line, beginning "Subject: ", low-key and specific.
- Sign off as ${sender}, DynamixAI.

FACTS
Business: ${lead.name}
Type: ${type}
Town: ${town || 'their town'}
Website: ${lead.website || 'unknown'}
Issue: ${lead.reason || 'see problems below'}
What we found:
${problems}`;
}
