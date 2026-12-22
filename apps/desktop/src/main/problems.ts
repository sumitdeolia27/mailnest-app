import type { ProblemKind } from '@mailnest/provider-contract';
import type { AuthProblem } from './auth/oauth';

/** Every sentence a person can see when Gmail or sign-in goes wrong. */
export const MAIL_PROBLEMS: Record<ProblemKind, string> = {
  offline: 'MailNest can’t reach Gmail. Check your internet connection.',
  signin: 'Google needs you to sign in again.',
  setup: 'Google refused the request. Check that the Gmail API is turned on in your Google Cloud project, then try again in a few minutes.',
  busy: 'Gmail is asking MailNest to slow down. It will try again in a minute.',
  failed: 'Gmail sent an answer MailNest couldn’t use. Try again.',
};

export const SIGN_IN_PROBLEMS: Record<AuthProblem, string> = {
  cancelled: 'Sign-in was cancelled.',
  denied: 'Access wasn’t given, so Gmail isn’t connected.',
  timeout: 'The sign-in page wasn’t finished in five minutes. Try again.',
  no_permission: 'MailNest didn’t get permission to read your mail. Connect again and tick the Gmail box on Google’s page.',
  offline: 'MailNest can’t reach Google. Check your internet connection.',
  bad_client: 'Google doesn’t recognise the sign-in file. Download it again from your Google Cloud project and choose the new one.',
  web_client: 'That file is for a website. In Google Cloud, create a client of type Desktop app and choose its file.',
  bad_file: 'That isn’t a Google sign-in file. Choose the JSON file you downloaded when you created the Desktop app client.',
  storage: 'Windows couldn’t store the sign-in securely, so nothing was saved.',
  failed: 'Google sign-in didn’t finish. Try again.',
};
