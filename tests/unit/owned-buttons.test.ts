import { createElement, type ComponentProps } from "react";
import { expect, it, vi } from "vitest";

import { OwnedProvider, UnlessOwned } from "@/components/catalog/owned";

import { renderPage } from "../support/render";

vi.mock("@/actions/ownership", () => ({ ownedOfProduct: vi.fn() }));

it("the server's page has the buy button, whoever asks for it", async () => {
  const html = await renderPage(
    createElement(
      OwnedProvider,
      { productId: "p" } as ComponentProps<typeof OwnedProvider>,
      createElement(UnlessOwned, { go: "Go to the course" } as ComponentProps<typeof UnlessOwned>, "Add to cart"),
    ),
  );
  expect(html).toContain("Add to cart");
  expect(html).not.toContain("Go to the course");
});
