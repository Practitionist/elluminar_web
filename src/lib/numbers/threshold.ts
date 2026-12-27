/**
 * The one rule about small numbers on a studio's pages. A count is shown only as the group of five it falls in, and below
 * five as "fewer than 5", nought included. So no number stands for fewer than five people, and neither does the
 * difference between any two numbers on a page: it is nought or at least five. Rounding does what hiding single cells
 * can't: a hidden cell could be worked out from the total and the others.
 *
 * Never send an exact count to the browser, not in a width or an attribute either.
 */
export const LEAST_PEOPLE = 5;

export type Shown = {
  /** The lower end of the group; 0 for "fewer than 5". The only number to calculate with. */
  atLeast: number;
  words: string;
};

export function shown(people: number): Shown {
  const atLeast = Math.floor(people / LEAST_PEOPLE) * LEAST_PEOPLE;
  return {
    atLeast,
    words: atLeast === 0 ? `fewer than ${LEAST_PEOPLE}` : `${atLeast} to ${atLeast + LEAST_PEOPLE - 1}`,
  };
}

/** One line of a picture. `share` is the length of its bar, 0 to 1, made from the shown numbers only. */
export type ShownBar = { label: string; people: Shown; share: number };

export function shownBar(label: string, people: number, of: Shown): ShownBar {
  const value = shown(people);
  return { label, people: value, share: of.atLeast === 0 ? 0 : value.atLeast / of.atLeast };
}
