import { googleSignInOn } from "@/lib/auth/google";

import { SignInForm } from "./sign-in-form";

export default function SignInPage() {
  return <SignInForm google={googleSignInOn()} />;
}
