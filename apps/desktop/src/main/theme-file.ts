import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import type { Theme } from '../shared/api';
import { THEMES } from '../shared/schemas';

const saved = z.object({ theme: z.enum(THEMES) });

/** The look chosen in Settings. It says nothing about the person or their mail, so it is kept as plain text. */
export function readTheme(file: string): Theme {
  try {
    return saved.parse(JSON.parse(readFileSync(file, 'utf8'))).theme;
  } catch {
    return 'system';
  }
}

/** Returns false when the choice could not be written, so it lasts only until MailNest closes. */
export function writeTheme(file: string, theme: Theme): boolean {
  try {
    writeFileSync(file, JSON.stringify({ theme }));
    return true;
  } catch {
    return false;
  }
}
