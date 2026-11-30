/**
 * Pure: no database. Every assistant text event the chat stores goes through this (lib/bast-chat/events.ts), and the release check
 * (lib/tasks/release-yes.ts) puts a card's why through it too, so a why quoted by the chat still matches what was stored.
 */

/**
 * House rule: no en or em dash in anything the reader sees. The model sometimes writes one anyway, so the server
 * swaps each (with the space around it) for ", " and collapses doubled spaces. Written as escapes on purpose.
 * The same scrubber is the backstop for three more slips: the words for ranking a task ("priority", "priorities",
 * "overdue" become "order", "order", "late"), literal bold marks (`**`), and heading marks at the start of a line.
 */
export function stripDashes(text: string): string {
  return text
    .replace(/\s*[\u2013\u2014]\s*/g, ', ')
    .replace(/\bpriorit(?:y|ies)\b/gi, 'order')
    .replace(/\boverdue\b/gi, 'late')
    .replace(/\*\*/g, '')
    .replace(/^[ \t]*#{1,6}[ \t]*/gm, '')
    .replace(/ {2,}/g, ' ');
}
