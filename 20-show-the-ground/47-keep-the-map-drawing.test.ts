import { describe, expect, it, vi } from "vitest";
import { redrawWhenTheContextIsBack, runEachStep } from "./47-keep-the-map-drawing";

describe("a frame's steps", () => {
  it("all run, in order, when none throws", () => {
    const ran: string[] = [];
    runEachStep([() => ran.push("pins"), () => ran.push("ghosts"), () => ran.push("scale")], new Set(), () => { throw new Error("nothing failed"); });
    expect(ran).toEqual(["pins", "ghosts", "scale"]);
  });

  it("go on past one that throws (the frame was lost at the first throw, and every frame after it), and it is said once however many frames it throws in", () => {
    const ran: string[] = [], said: unknown[] = [], failed = new Set<() => void>();
    const steps = [() => { ran.push("pins"); }, () => { throw new Error("no such pin"); }, () => { ran.push("scale"); }];
    for (let frame = 0; frame < 3; frame++) runEachStep(steps, failed, (e) => said.push(e));
    expect(ran).toEqual(["pins", "scale", "pins", "scale", "pins", "scale"]);
    expect(said).toHaveLength(1);
    expect((said[0] as Error).message).toBe("no such pin");
  });

  it("says each failing step once of its own", () => {
    const said: string[] = [], failed = new Set<() => void>();
    const steps = [() => { throw new Error("first"); }, () => { throw new Error("second"); }];
    runEachStep(steps, failed, (e) => said.push((e as Error).message));
    runEachStep(steps, failed, (e) => said.push((e as Error).message));
    expect(said).toEqual(["first", "second"]);
  });
});

describe("a graphics context given back", () => {
  it("asks for a frame (the map draws only when asked, and stayed blank until touched), and for nothing when the context is only lost", () => {
    const heard = new Map<string, EventListener>();
    const canvas = { addEventListener: (name: string, fn: EventListener) => { heard.set(name, fn); } } as unknown as HTMLCanvasElement;
    const requestRender = vi.fn();
    redrawWhenTheContextIsBack(canvas, requestRender);
    expect([...heard.keys()]).toEqual(["webglcontextrestored"]);
    expect(requestRender).not.toHaveBeenCalled();
    heard.get("webglcontextrestored")!(new Event("webglcontextrestored"));
    expect(requestRender).toHaveBeenCalledTimes(1);
  });
});
