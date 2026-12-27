import { env } from "@/env";

/** Sign-in with Google is offered only with both keys. */
export const googleSignInOn = () => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
