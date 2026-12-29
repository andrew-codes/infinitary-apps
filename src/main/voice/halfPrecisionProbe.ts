import { recognizerFailureIn } from "@shared/voiceRecognizer";

/**
 * A 118-byte ONNX model (opset 13) with the speech encoder's first step
 * alone: `x`, four float32, cast to float16 and back to float32 as `y`. Its
 * answer needs no speech model, so it comes before the 1.6 GB download.
 */
const CAST_MODEL =
  "CAgSA2xhYjpnCh8KAXgSAWgaBnRvX2YxNiIEQ2FzdCoJCgJ0bxgKoAECCh8KAWgSAXkaBnRvX2YzMiIEQ2FzdCoJCgJ0bxgBoAECEgFnWg8KAXgSCgoICAESBAoCCARiDwoBeRIKCggIARIECgIIBEIECgAQDQ==";

/** The parts of the speech library (`onnxruntime-node`) the probe uses. */
export type ProbeLibrary = {
  InferenceSession: {
    create: (
      model: Uint8Array,
      options: { executionProviders: string[]; graphOptimizationLevel: "disabled" },
    ) => Promise<{ run: (feeds: Record<string, never>) => Promise<unknown> }>;
  };
  Tensor: new (type: "float32", data: Float32Array, dims: number[]) => unknown;
};

/**
 * Whether the graphics card the speech library opens does 16-bit shader work
 * (WebGPU's `shader-f16`), which the fp16 encoder needs. Making a session
 * compiles no shader and succeeds on any card, so only the run tells. Throws
 * for any other failure, which says nothing about the card.
 */
export async function runsHalfPrecision(library: ProbeLibrary, device: string): Promise<boolean> {
  try {
    const session = await library.InferenceSession.create(Buffer.from(CAST_MODEL, "base64"), {
      executionProviders: [device],
      // The optimizer would fold the two casts away.
      graphOptimizationLevel: "disabled",
    });
    const x = new library.Tensor("float32", new Float32Array([0.5, 1.25, -3, 65504]), [4]);
    await session.run({ x: x as never });
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (recognizerFailureIn(message) === "graphics-f16") return false;
    throw error;
  }
}
