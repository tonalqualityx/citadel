/**
 * Rule emergencies (task 95cfe4ed; spec 3.2): a task assigned to the owner that is a security flag or a site down reaches the
 * first board slots on the next poll, not the next check-in. The tag sets and patterns are ported from the front session's
 * check-in (`~/.claude/tools/front-session/checkin.py`, SECURITY_TAGS, SITE_DOWN_TAGS, SECURITY_RE, SITE_DOWN_RE) so the board and
 * the check-in call the same things critical. Change them together.
 */

export const SECURITY_TAGS: readonly string[] = ['security', 'security-flag', 'inquisitor', 'compromise'];
export const SITE_DOWN_TAGS: readonly string[] = ['site-down', 'outage', 'uptime', 'down'];
export const EMERGENCY_TAGS: readonly string[] = [...SECURITY_TAGS, ...SITE_DOWN_TAGS];

export const SECURITY_RE = new RegExp(
  '\\b(security|insecure|exposed|exposure|compromised?|malware|hacked|breach(ed)?|vulnerab\\w*|leak(ed)?|'
  + 'phishing|rotate\\b[^.]{0,40}?\\b(token|key|credential|password|secret)s?)\\b',
  'i',
);

// Only words that mean an outage. "take it offline" is a planned shutdown, so offline counts only as something the site is or
// went. "wipe the old site down to the rebrand message" is a cleanup, so "down to" never counts, and a bare "site down" counts
// only where the phrase ends (end of title, punctuation, or "again", "alert", "for", "since").
export const SITE_DOWN_RE = new RegExp(
  '\\b(down alert|outage|unreachable|not loading'
  + '|(is|went|still|goes|was) (down|offline)(?!\\s+to\\b)'
  + "|(site|server|website)(?:'s)? (down|offline)(?=\\s*(?:$|[,.;:!?)]|-|(?:again|alert|for|since)\\b)))",
  'i',
);

/** The open statuses a rule emergency task can be in (spec 3.2). */
export const RULE_TASK_STATUSES = ['not_started', 'in_progress', 'blocked', 'review'] as const;

export type EmergencyReason = 'security' | 'site_down';

export function emergencyReasons(task: { title: string; tags: readonly string[] }): EmergencyReason[] {
  const tags = new Set(task.tags.map((t) => t.toLowerCase()));
  const out: EmergencyReason[] = [];
  if (SITE_DOWN_TAGS.some((t) => tags.has(t)) || SITE_DOWN_RE.test(task.title)) out.push('site_down');
  if (SECURITY_TAGS.some((t) => tags.has(t)) || SECURITY_RE.test(task.title)) out.push('security');
  return out;
}

export function isRuleEmergencyTask(task: { title: string; tags: readonly string[] }): boolean {
  return emergencyReasons(task).length > 0;
}
