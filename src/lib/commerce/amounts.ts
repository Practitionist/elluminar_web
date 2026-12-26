import "server-only";

import { InvalidAmountError, rupeesToMinor } from "@/lib/money";
import { ActionError } from "@/lib/safe-action";

/**
 * Form rupees → paise for server actions: the single place a human-entered
 * amount crosses into integer money, with an error a human can act on.
 */
export function amountInputToMinor(rupees: number): bigint {
  try {
    return rupeesToMinor(rupees);
  } catch (err) {
    if (err instanceof InvalidAmountError) {
      throw new ActionError("Amounts can have at most two decimal places.");
    }
    throw err;
  }
}
