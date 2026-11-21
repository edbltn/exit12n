import { describe, expect, it } from "vitest";
import { asked } from "./15-read-the-data-files";

describe("a data file's URL as the page asks for it", () => {
  it("names the build on the final map, so a republish never comes from the cache of the build before (11/21)", () => {
    expect(asked("./10-fetch-the-ground/data/region.json", "final", "20261121T234813Z-73eb069")).toBe("./10-fetch-the-ground/data/region.json?v=20261121T234813Z-73eb069");
    expect(asked("./15-scan-the-structures/data/trees.i16.gz?x=1", "final", "b 1")).toBe("./15-scan-the-structures/data/trees.i16.gz?x=1&v=b%201");
  });
  it("leaves the editor's URLs, and a page without a build name (the dev server), as they are", () => {
    expect(asked("./10-fetch-the-ground/data/region.json", "map", "20261121T234813Z-73eb069")).toBe("./10-fetch-the-ground/data/region.json");
    expect(asked("./10-fetch-the-ground/data/region.json", "final", "")).toBe("./10-fetch-the-ground/data/region.json");
    expect(asked("./10-fetch-the-ground/data/region.json", "final", "dev")).toBe("./10-fetch-the-ground/data/region.json");
  });
});
