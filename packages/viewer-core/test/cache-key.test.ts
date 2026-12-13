import { describe, expect, it } from "vitest";
import { cacheKeyFor } from "../src/cache";

describe("cacheKeyFor", () => {
  it("muda quando o arquivo muda e é seguro como nome de arquivo", () => {
    const a = cacheKeyFor({ name: "Edifício A/rev 1.ifc", size: 100, lastModified: 1 });
    const b = cacheKeyFor({ name: "Edifício A/rev 1.ifc", size: 101, lastModified: 1 });
    const c = cacheKeyFor({ name: "Edifício A/rev 1.ifc", size: 100, lastModified: 2 });
    expect(a).not.toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^[A-Za-z0-9._-]+\.frag$/);
    expect(cacheKeyFor({ name: "Edifício A/rev 1.ifc", size: 100, lastModified: 1 })).toBe(a);
  });
});
