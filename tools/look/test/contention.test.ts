import { describe, expect, it } from "vitest";
import { appOf, busyApps, contended } from "../src/contention.ts";

const PS = [
  "128.3 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Versions/1/Helpers/Google Chrome Helper (GPU).app/Contents/MacOS/Google Chrome Helper (GPU)",
  " 40.2 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  " 47.7 /System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer",
  " 22.0 claude",
  "  3.1 /usr/sbin/cfprefsd",
  " 90.0 /Users/x/.nvm/versions/node/v24/bin/node",
];
const scene = { drawCalls: 3, triangles: 294924 };

describe("the busy-machine note", () => {
  it("names apps as a person knows them, summing an app's helpers", () => {
    expect(
      appOf("/Applications/Google Chrome.app/Contents/Frameworks/X.framework/Helpers/H.app/Contents/MacOS/H"),
    ).toBe("Google Chrome");
    expect(appOf("/System/Library/PrivateFrameworks/SkyLight.framework/Resources/WindowServer")).toBe("WindowServer");
    expect(busyApps(PS)).toEqual([
      { name: "Google Chrome", cpu: 169 },
      { name: "WindowServer", cpu: 48 },
      { name: "claude", cpu: 22 },
    ]);
  });

  it("says what to close when the scene drew what it should and other apps are busy", () => {
    const note = contended(scene, scene, busyApps(PS), 3, 10).join("\n");
    expect(note).toContain("busy machine");
    expect(note).toContain("Google Chrome is using 169% CPU (a browser tab");
    expect(note).toContain("WindowServer is using 48% CPU (drawing the screen");
  });

  it("says nothing when the scene drew more than its budget (the code changed) or nothing else is busy", () => {
    expect(contended({ ...scene, triangles: scene.triangles + 1 }, scene, busyApps(PS), 3, 10)).toEqual([]);
    expect(contended(scene, scene, [], 1, 10)).toEqual([]);
    expect(contended(scene, scene, [], 12, 10).join("\n")).toContain("the load is 12.0 on 10 cores");
  });
});
