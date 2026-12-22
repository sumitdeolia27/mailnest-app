/**
 * Any mention of a code, signing in or confirming. Broad on purpose: "482913 is your Instagram code",
 * "Use 482913 to sign in" and "Steam Guard code 4F8K2" all name it differently.
 */
const CODE_WORDS = /\b(?:otp|2fa|pin|pass ?codes?|passwords?|one[- ]time|two[- ]factor|two[- ]step|verif\w*|authenticat\w*|codes?|sign[- ]?in|log[- ]?in|confirm\w*)\b/i;
/** Words that name the code itself, so the number next to them is the code and not a date or order number. */
const STRONG_WORDS = /\b(?:otp|2fa|pin|pass ?codes?|passwords?|one[- ]time|codes?|verif\w*)\b/i;

/**
 * Four to eight digits, possibly split in two, or a short mix of capitals and digits.
 * Prices, long numbers, dates and times don't count.
 */
const CODE_SHAPE = /(?<![\d.,/:₹$€£])\d{3,4}[ -]?\d{1,4}(?![\d.,/:]*\d)|\b(?=[A-Z]*\d)(?=\d*[A-Z])[A-Z0-9]{5,8}\b/;

/** Shown instead of a preview that may contain a code. */
export const HIDDEN_PREVIEW = 'Preview hidden because it may contain a code';

/** True when text looks like it carries a one-time code. Errs towards true, because the cost is only a hidden preview. */
export const mayHoldCode = (text: string) => CODE_WORDS.test(text) && CODE_SHAPE.test(text);

/** Digits are copied without the spaces or dashes some senders put in the middle. */
const tidy = (code: string) => (/^[\d -]+$/.test(code) ? code.replace(/[ -]/g, '') : code);
const shapeIn = (text: string) => {
  const match = CODE_SHAPE.exec(text);
  return match ? tidy(match[0]) : null;
};

/**
 * The code in a message the person opened, ready to copy: from the subject, else from the line that names
 * a code, or the short line right after it. Null when no code is clear. Nothing is kept.
 */
export function findCode(subject: string, body: string): string | null {
  if (mayHoldCode(subject)) return shapeIn(subject);
  const lines = body.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (const words of [STRONG_WORDS, CODE_WORDS]) {
    for (const [index, line] of lines.entries()) {
      if (!words.test(line)) continue;
      const here = shapeIn(line);
      if (here) return here;
      const next = lines[index + 1];
      if (next && /^[A-Z0-9][A-Z0-9 -]{2,14}$/.test(next)) {
        const alone = shapeIn(next);
        if (alone) return alone;
      }
    }
  }
  return null;
}
