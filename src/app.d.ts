import type { Logger } from 'pino';
import type { User } from '#lib/server/accounts/sessions.js';

declare global {
  namespace App {
    interface Error {
      message: string;
      requestId: string;
    }
    interface Locals {
      requestId: string;
      log: Logger;
      /** Who is signed in. */
      user: User | null;
    }
  }
}

export {};
