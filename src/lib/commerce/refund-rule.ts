/**
 * The refund rules that new sales are made under. Each order item keeps the number it was sold with
 * (`OrderItem.refundRuleVersion`), so a sale is always judged by the rule its buyer agreed to.
 *
 * To change a rule: raise this number, add the new version beside the old one in `project-refund.ts` and
 * `course-refund.ts`, and leave the old one as it is. The words for buyers are in `refund-terms.ts`.
 */
export const REFUND_RULE_VERSION = 1;

/** The rule of a sale. Throws for a version nobody wrote, instead of judging it by another. */
export function refundRuleOf<Rule>(rules: Record<number, Rule>, version: number): Rule {
  const rule = rules[version];
  if (rule === undefined) throw new Error(`there is no refund rule ${version}`);
  return rule;
}
