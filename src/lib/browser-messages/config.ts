import "server-only";

import { env } from "@/env";

/** Whether this installation can send messages to browsers. Without both keys the feature is nowhere, and no error. */
export const browserMessagesConfigured = () => Boolean(env.WEB_PUSH_PUBLIC_KEY && env.WEB_PUSH_PRIVATE_KEY);

/** What a browser needs to allow our messages and nobody else's. Not a secret. */
export const publicPushKey = () => (browserMessagesConfigured() ? env.WEB_PUSH_PUBLIC_KEY! : null);
