import { describe, expect, it } from "vite-plus/test";

import {
  fileAddressDirectory,
  fileAddressPanelPath,
  fileAddressSuggestions,
  parseFileAddress,
} from "./filePathBar.logic";

describe("file address navigation", () => {
  const cwd = "/home/dev/workspace";

  it.each([
    [
      "'/home/dev/workspace/nested file.txt'",
      "/home/dev/workspace/nested file.txt",
      "nested file.txt",
    ],
    ["./src/index.ts", "/home/dev/workspace/./src/index.ts", "src/index.ts"],
    [
      '"docs/release notes.md"',
      "/home/dev/workspace/docs/release notes.md",
      "docs/release notes.md",
    ],
    ["'config file.ts'", "/home/dev/workspace/config file.ts", "config file.ts"],
    [
      String.raw`'docs/Jo'\''s notes.md'`,
      "/home/dev/workspace/docs/Jo's notes.md",
      "docs/Jo's notes.md",
    ],
    [
      "link/../note.txt",
      "/home/dev/workspace/link/../note.txt",
      "/home/dev/workspace/link/../note.txt",
    ],
    ["~/workspace/docs/", "/home/dev/workspace/docs/", "docs"],
    ["~/workspace", "/home/dev/workspace", ""],
    ["/home/dev/another/file.ts", "/home/dev/another/file.ts", "/home/dev/another/file.ts"],
  ])("opens %s with the proper workspace-relative or host path", (value, absolute, panel) => {
    expect(parseFileAddress(value, cwd, "/home/dev")).toBe(absolute);
    expect(fileAddressPanelPath(absolute, cwd)).toBe(panel);
  });

  it("uses the target host drive and preserves literal POSIX path separators", () => {
    expect(parseFileAddress("src/main.ts", "D:\\Workspace", null)).toBe(
      "D:\\Workspace\\src\\main.ts",
    );
    expect(fileAddressPanelPath("d:/workspace/src/main.ts", "D:\\Workspace")).toBe("src/main.ts");
    expect(fileAddressDirectory("/srv/literal\\name")).toEqual({
      directory: "/srv",
      prefix: "literal\\name",
    });
  });

  it("offers at most eight prefix matches with directories first", () => {
    const result = fileAddressSuggestions(
      {
        entries: [
          ...Array.from({ length: 8 }, (_, index) => ({
            path: `read${index}.md`,
            kind: "file" as const,
          })),
          { path: "READ docs", kind: "directory" },
          { path: "skip", kind: "file" },
        ],
        truncated: false,
      },
      fileAddressDirectory("/home/dev/re"),
    );
    expect(result.items).toHaveLength(8);
    expect(result.items[0]?.completion).toBe("/home/dev/READ docs/");
    expect(result.hasMore).toBe(true);
  });
});
