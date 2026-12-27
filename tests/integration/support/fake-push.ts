import type { PushAnswer, PushTarget } from "@/lib/browser-messages/push";

/** Stand-in for the browsers' push services. No test sends a real message. */

type Sent = { endpoint: string; text: string; usefulForSeconds: number; urgent: boolean };

const sent: Sent[] = [];
const answers = new Map<string, PushAnswer>();

export const fakePush = {
  sent,
  /** What the service answers for this browser from now on. */
  answer: (endpoint: string, answer: PushAnswer) => void answers.set(endpoint, answer),
  reset() {
    sent.length = 0;
    answers.clear();
  },
  async push(target: PushTarget, text: string, options: { usefulForSeconds: number; urgent: boolean }) {
    sent.push({ endpoint: target.endpoint, text, ...options });
    return answers.get(target.endpoint) ?? "sent";
  },
};
