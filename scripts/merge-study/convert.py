"""Merge a decoder adapter and write a System One GGUF with llama.cpp's converter."""

import argparse
import gc
import json
import sys
import tempfile
from pathlib import Path

import torch

from model import BASES, ENCODERS, Ranker, template


def serving_template(name):
    # llama.cpp's Jinja lexer drops a final literal newline. Keep the answer
    # at the same token boundary as training by ending with an empty expression.
    return template(name) + "{{ '' }}"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("llama_cpp", type=Path)
    parser.add_argument("checkpoint", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    recipe = json.loads((args.checkpoint / "recipe.json").read_text())
    name = recipe["base"]
    if name in ENCODERS or name == "tev":
        raise ValueError("Only export non-experimental decoders; score encoders and lab-only Tev with fit.py")
    if BASES[name][1] != recipe["revision"] or args.out.exists():
        raise ValueError("Need the same base revision and a new output path")
    sys.path.insert(0, str(args.llama_cpp))
    sys.path.insert(0, str(args.llama_cpp / "gguf-py"))
    import gguf
    from conversion.qwen import Qwen3_5TextModel
    from conversion.gemma import Gemma4Model, Gemma4UnifiedModel

    with tempfile.TemporaryDirectory(dir=args.out.parent) as scratch:
        ranker = Ranker(name, recipe["rank"], args.checkpoint)
        model = ranker.model.merge_and_unload(safe_merge=True)
        model.save_pretrained(scratch)
        ranker.tokenizer.save_pretrained(scratch)
        del model, ranker
        gc.collect()
        cls = {"gemma": Gemma4Model, "gemma12": Gemma4UnifiedModel}.get(name, Qwen3_5TextModel)
        # The source Qwen config can still name speculative decoding layers
        # that the text-only CausalLM did not load or fine-tune.
        Qwen3_5TextModel.no_mtp = True
        with torch.inference_mode():
            export = cls(Path(scratch), gguf.LlamaFileType.MOSTLY_Q8_0, args.out, model_name=recipe["id"])
            writer = export.gguf_writer
            writer.add_decision_type(gguf.DecisionType.PPLX_DECIDER)
            writer.add_decision_temperature("choice", 1.0)
            writer.add_chat_template([{"name": "systemone", "template": serving_template(name)}])
            export.write()


if __name__ == "__main__":
    main()
