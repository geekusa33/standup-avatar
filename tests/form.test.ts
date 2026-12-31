import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getFunctionName } from "convex/server";
import { afterEach, expect, it, vi } from "vitest";
import { PRESETS } from "../convex/lib/presets";
import App from "../src/App";

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0]) => {
    if (getFunctionName(ref) === "avatars:list") {
      return PRESETS.map((a) => ({ ...a, imageUrl: "/" + a.slug + ".png" }));
    }
    return undefined;
  },
  useMutation: vi.fn(),
}));

afterEach(() => vi.unstubAllGlobals());

it("offers four presets and explains public sharing before the submit button", () => {
  vi.stubGlobal("window", { location: { hash: "" } });
  const html = renderToStaticMarkup(createElement(App));
  for (const name of ["Ada", "Marcus", "Priya", "Bolt"]) {
    expect(html).toContain("<strong>" + name + "</strong>");
  }
  expect(html).not.toMatch(/type="file"|your photo/i);
  expect(html).toMatch(/public gallery[\s\S]+Make my standup/);
});
