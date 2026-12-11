import { describe, expect, it } from "vitest";
import { flattenItemData } from "../src/properties";

describe("flattenItemData", () => {
  it("separa atributos diretos, Psets e quantidades", () => {
    const item = {
      _category: { value: "IFCWALL" },
      _localId: { value: 42 },
      _guid: { value: "2O2Fr$t4X7Zf8NOew3FLOH" },
      Name: { value: "Parede básica 20 cm" },
      Tag: { value: "1234" },
      IsDefinedBy: [
        {
          _category: { value: "IFCPROPERTYSET" },
          Name: { value: "Pset_WallCommon" },
          HasProperties: [
            { Name: { value: "IsExternal" }, NominalValue: { value: true, type: "IFCBOOLEAN" } },
            { Name: { value: "FireRating" }, NominalValue: { value: "REI120", type: "IFCLABEL" } },
          ],
        },
        {
          _category: { value: "IFCELEMENTQUANTITY" },
          Name: { value: "Qto_WallBaseQuantities" },
          Quantities: [
            { Name: { value: "Length" }, LengthValue: { value: 5.2 } },
            { Name: { value: "NetVolume" }, VolumeValue: { value: 3.12 } },
          ],
        },
      ],
    };

    const r = flattenItemData(item);

    expect(r.category).toBe("IFCWALL");
    expect(r.guid).toBe("2O2Fr$t4X7Zf8NOew3FLOH");
    expect(r.name).toBe("Parede básica 20 cm");
    expect(r.groups[0]).toEqual({
      name: "Atributos",
      kind: "attributes",
      properties: [
        { name: "Name", value: "Parede básica 20 cm" },
        { name: "Tag", value: "1234" },
      ],
    });
    expect(r.groups[1]).toEqual({
      name: "Pset_WallCommon",
      kind: "pset",
      properties: [
        { name: "IsExternal", value: true, type: "IFCBOOLEAN" },
        { name: "FireRating", value: "REI120", type: "IFCLABEL" },
      ],
    });
    expect(r.groups[2]).toEqual({
      name: "Qto_WallBaseQuantities",
      kind: "quantities",
      properties: [
        { name: "Length", value: 5.2, type: "LengthValue" },
        { name: "NetVolume", value: 3.12, type: "VolumeValue" },
      ],
    });
  });

  it("tolera item sem Psets e valores ausentes", () => {
    const r = flattenItemData({ _category: { value: "IFCSLAB" }, Name: { value: null } });
    expect(r.category).toBe("IFCSLAB");
    expect(r.name).toBeNull();
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]!.properties).toEqual([{ name: "Name", value: null }]);
  });
});
