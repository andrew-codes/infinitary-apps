import { describe, expect, it } from "vitest";
import { type ProbeLibrary, runsHalfPrecision } from "./halfPrecisionProbe";

/** The speech library with a card whose run of the probe's model ends in `error`, or in its four numbers. */
function libraryWhoseRun(error: string | null): ProbeLibrary {
  return {
    InferenceSession: {
      create: async () => ({
        run: async () => {
          if (error) throw new Error(error);
          return { y: { data: new Float32Array([0.5, 1.25, -3, 65504]) } };
        },
      }),
    },
    Tensor: class {},
  };
}

// #1366, #1545: a card without 16-bit shader work was offered dictation that failed on every try.
describe("whether the graphics card runs the encoder's 16-bit work", () => {
  it("is no on the library's own refusal, yes when the step runs, and unknown on any other failure", async () => {
    // onnxruntime-node 1.24.3's own words on a Vulkan card without shaderFloat16.
    const refusal =
      "Non-zero status code returned while running Cast node. Name:'to_f16' Status Message: shader_helper.cc:403 GenerateSourceCode Program Cast requires f16 but the device does not support it.";
    await expect(runsHalfPrecision(libraryWhoseRun(refusal), "webgpu")).resolves.toBe(false);
    await expect(runsHalfPrecision(libraryWhoseRun(null), "webgpu")).resolves.toBe(true);
    await expect(
      runsHalfPrecision(libraryWhoseRun("Failed to get a WebGPU adapter."), "webgpu"),
    ).rejects.toThrow("Failed to get a WebGPU adapter.");
  });
});
