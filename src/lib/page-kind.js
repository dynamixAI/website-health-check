// Works out how a homepage was built, from its code alone, so we know how to read it:
//   'page'  - a finished page: the code is what visitors see, so reading it is enough
//   'app'   - a JavaScript app with some content in the code; parts may only appear later
//   'shell' - an almost empty shell the browser fills in; the code tells us little
// See docs/checks.md for why the third case can't be judged from the code alone.

const FEW_LINKS = 5;
const LITTLE_TEXT = 200;

export function pageKind(facts) {
  if (!facts) return 'page';
  // a forwarding page: only a browser follows it to the real content
  if (facts.forwards && (facts.sampleText || '').length < LITTLE_TEXT) return 'shell';
  // with no code on the page, what we read is all there is
  const scripted = facts.scripts === undefined || facts.scripts > 0;
  if (!scripted) return 'page';
  const text = (facts.sampleText || '').length;
  if (text < LITTLE_TEXT) return 'shell';
  if (facts.appMarkers && facts.linkCount < FEW_LINKS) return 'shell';
  if (facts.jsNotice && facts.linkCount < 15) return 'shell';
  if (facts.appMarkers) return 'app';
  return 'page';
}

// Details we'd report as missing. On a JavaScript app we open the page in a real
// browser to confirm before saying any of these are missing.
export function missingDetails(facts) {
  if (!facts) return [];
  const missing = [];
  if (facts.telLinks === 0) missing.push('phone');
  const canContact = facts.hasForm || facts.emails.length > 0 || facts.telLinks > 0
    || facts.contactLink || facts.phoneText || facts.phoneInCode;
  if (!canContact) missing.push('contact');
  if (!facts.hasAddress) missing.push('address');
  if (facts.hasForm && !facts.hasPrivacy) missing.push('privacy');
  return missing;
}

// Should we open the page in a browser before reporting on its content?
export function needsBrowser(kind, facts) {
  if (kind === 'shell') return true;
  if (kind === 'app') return missingDetails(facts).length > 0;
  return false;
}
