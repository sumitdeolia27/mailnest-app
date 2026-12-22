import type { ErrorCode, MailNestApi, Result } from '../../../shared/api';

declare global {
  interface Window { mailnest: MailNestApi }
}

export const api = window.mailnest;

const UNKNOWN = 'Something went wrong. Try again.';

/** An error whose message was written for people. */
export class ApiError extends Error {
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
  }
}

/** Returns the data, or throws an ApiError. Technical details from Electron are never passed on. */
export async function unwrap<T>(pending: Promise<Result<T>>): Promise<T> {
  let result: Result<T>;
  try {
    result = await pending;
  } catch {
    throw new ApiError('internal', UNKNOWN);
  }
  if (!result.ok) throw new ApiError(result.error.code, result.error.message);
  return result.data;
}

export const messageOf = (error: unknown) => (error instanceof ApiError ? error.message : UNKNOWN);
