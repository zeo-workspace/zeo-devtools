// @vitest-environment happy-dom
// Story 075, task 3.1 (R3.1): while `grab()` waits for the capture video to start, it asks the
// capture for a frame. A tab capture delivers a frame only when the tab repaints, and
// `video.play()` resolves only on a frame. A new stream whose repaints all came before its
// video was attached got no first frame until the fallback showed the overlay again, about 5 s
// later — measured with 20 repeats x 4 workers of e2e/picker.spec.ts on two CPUs, 2026-12-02:
// `play()` p99 5032 ms, 3 of 63 grabs (the re-share after Stop sharing). Chromium's
// `ImageCapture.grabFrame()` makes the source send a refresh frame, which reaches the video too:
// 0 of 60 with it, `play()` p99 173 ms.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FRAME_WAIT_MS, TabCapture } from "../../src/client/capture.js";

beforeEach(() => {
  vi.useFakeTimers();
  // happy-dom accepts only its own MediaStream as srcObject; the fake stream below stands in for
  // a tab capture.
  vi.spyOn(HTMLMediaElement.prototype, "srcObject", "set").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const tabTrack = {
  getSettings: () => ({ displaySurface: "browser" }),
  stop: () => {},
  addEventListener: () => {},
};

async function liveCapture(): Promise<TabCapture> {
  const stream = { getVideoTracks: () => [tabTrack], getTracks: () => [tabTrack] };
  vi.stubGlobal("navigator", {
    mediaDevices: { getDisplayMedia: () => Promise.resolve(stream) },
  });
  const capture = new TabCapture();
  await expect(capture.start()).resolves.toEqual({ ok: true });
  return capture;
}

/** `play()` that resolves only when the test says the first frame arrived. */
function pendingPlay(): () => void {
  let firstFrame: () => void = () => {};
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(
    () => new Promise<void>((resolve) => (firstFrame = resolve)),
  );
  return () => firstFrame();
}

/** A stand-in for Chromium's `ImageCapture`, recording the tracks and the frames asked for. */
function fakeImageCapture() {
  const tracks: unknown[] = [];
  const grabFrame = vi.fn(() => Promise.resolve({ close: () => {} }));
  vi.stubGlobal(
    "ImageCapture",
    class {
      constructor(track: unknown) {
        tracks.push(track);
      }
      grabFrame = grabFrame;
    },
  );
  return { tracks, grabFrame };
}

const RECT = [{ x: 0, y: 0, w: 10, h: 10 }];

describe("TabCapture asks for a frame while the video starts (R3.1)", () => {
  it("asks the capture's own track for frames until play() resolves, then stops", async () => {
    const firstFrame = pendingPlay();
    const { tracks, grabFrame } = fakeImageCapture();
    const capture = await liveCapture();

    void capture.grab(RECT, () => {});
    await vi.advanceTimersByTimeAsync(250);
    expect(grabFrame.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(tracks.every((t) => t === tabTrack)).toBe(true);

    firstFrame();
    await vi.advanceTimersByTimeAsync(0);
    const asked = grabFrame.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(grabFrame.mock.calls.length).toBe(asked);
  });

  it("hostile: a video that never plays stops being asked for at the fallback", async () => {
    pendingPlay();
    const { grabFrame } = fakeImageCapture();
    const capture = await liveCapture();

    const grabbed = capture.grab(RECT, () => {});
    await vi.advanceTimersByTimeAsync(FRAME_WAIT_MS + 100);
    await expect(grabbed).resolves.toEqual({ ok: false, reason: "grab_failed" });
    const asked = grabFrame.mock.calls.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(grabFrame.mock.calls.length).toBe(asked);
  });

  it("a frame request that rejects, or a browser without ImageCapture, changes nothing else", async () => {
    pendingPlay();
    vi.stubGlobal(
      "ImageCapture",
      class {
        grabFrame = () => Promise.reject(new DOMException("no frame", "InvalidStateError"));
      },
    );
    const capture = await liveCapture();
    const grabbed = capture.grab(RECT, () => {});
    await vi.advanceTimersByTimeAsync(FRAME_WAIT_MS + 100);
    await expect(grabbed).resolves.toEqual({ ok: false, reason: "grab_failed" });

    vi.unstubAllGlobals();
    const plain = await liveCapture();
    const again = plain.grab(RECT, () => {});
    await vi.advanceTimersByTimeAsync(FRAME_WAIT_MS + 100);
    await expect(again).resolves.toEqual({ ok: false, reason: "grab_failed" });
  });
});
