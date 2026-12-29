"""One representation per backbone, shared by fitting and scoring."""

import json
from pathlib import Path
from string import ascii_uppercase

import torch
from peft import LoraConfig, PeftModel, get_peft_model
from safetensors.torch import load_file, save_file
from transformers import AutoModel, AutoTokenizer, Gemma4ForCausalLM, Gemma4UnifiedForCausalLM, Qwen3_5ForCausalLM


# Pin the revisions as a model update can also change its tokenizer.
BASES = {
    "qwen": ("Qwen/Qwen3.5-4B", "851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a", Qwen3_5ForCausalLM),
    "gemma": ("google/gemma-4-E4B-it", "4ecc2ba63bcac23ba4a767fc87025b1450f84c9c", Gemma4ForCausalLM),
    "modernbert": ("answerdotai/ModernBERT-large", "45bb4654a4d5aaff24dd11d4781fa46d39bf8c13", AutoModel),
    "ettin": ("jhu-clsp/ettin-encoder-400m", "7662476d60abb071a5bd319c9f3074f3072c062d", AutoModel),
    "tev": ("togethercomputer/Tev1-4B-experimental", "0b7becf017daa0e5eb222f8ce7483c8c8259c52f", Qwen3_5ForCausalLM),
    "clef": ("Cloudflare/clef-flash", "22b75507981345858dd152fbd9a6f8c0c4068b0a", Qwen3_5ForCausalLM),
    "gemma12": ("google/gemma-4-12B-it", "43c9d014b231474fa7212dbb48a762566c2b255d", Gemma4UnifiedForCausalLM),
}
ENCODERS = {"modernbert", "ettin"}


def template(name):
    # The same template is embedded in the GGUF. System One supplies options
    # in request order with one single-token letter per candidate.
    body = (
        "{{ instructions }}\n"
        "{% for k,v in state.items() %}{{ k }}: {{ v | tojson }}\n{% endfor %}"
        "{% for o in options %}{{ o.label }}. {{ o.key }}: {{ o.description }}\n{% endfor %}"
        "Answer with just the letter."
    )
    if name.startswith("gemma"):
        return "<bos><|turn>user\n" + body + "<turn|>\n<|turn>model\n"
    return "<|im_start|>user\n" + body + "<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n"


def device():
    if torch.cuda.is_available():
        return "cuda"
    if torch.backends.mps.is_available():
        return "mps"
    return "cpu"


class Prompts:
    def __init__(self, name):
        self.name = name
        self.encoder = name in ENCODERS
        source, revision, _ = BASES[name]
        self.tokenizer = AutoTokenizer.from_pretrained(source, revision=revision)
        if not self.encoder:
            from jinja2.sandbox import ImmutableSandboxedEnvironment
            env = ImmutableSandboxedEnvironment(keep_trailing_newline=True)
            env.filters["tojson"] = lambda v: json.dumps(v, ensure_ascii=False)
            self.render = env.from_string(template(name)).render
            codes = [self.encode(c) for c in ascii_uppercase]
            if any(len(c) != 1 for c in codes) or len({c[0] for c in codes}) != 26:
                raise ValueError("System One needs distinct single-token answer letters")
            self.letters = [c[0] for c in codes]

    def encode(self, text):
        return self.tokenizer.encode(text, add_special_tokens=False)

    def inputs(self, row, keys):
        if not 2 <= len(keys) <= 26:
            raise ValueError("The study covers two through 26 options")
        positions = []
        if self.encoder:
            # A bidirectional pass shares the entire case across choices. A
            # marker after each description gives that option its own score.
            tok = self.tokenizer
            ids = [tok.cls_token_id] + self.encode(row["instructions"] + "\n" + json.dumps(row["state"], ensure_ascii=False))
            ids.append(tok.sep_token_id)
            for key in keys:
                ids.extend(self.encode(f"{key}: {row['criteria'][key]}"))
                positions.append(len(ids))
                ids.append(tok.sep_token_id)
        else:
            options = [dict(label=ascii_uppercase[i], key=k, description=row["criteria"][k]) for i, k in enumerate(keys)]
            ids = self.encode(self.render(state=row["state"], instructions=row["instructions"], options=options))
        return ids, positions


class Ranker(Prompts):
    def __init__(self, name, rank, checkpoint: Path | None = None):
        super().__init__(name)
        self.device = device()
        source, revision, cls = BASES[name]
        # Turing GPUs can allocate bfloat16 tensors but lack native arithmetic.
        no_bf16 = self.device == "cuda" and not torch.cuda.is_bf16_supported(including_emulation=False)
        saved = json.loads((checkpoint / "recipe.json").read_text()).get("dtype") if checkpoint else None
        if self.device == "cpu" or saved == "torch.float32" or (no_bf16 and self.encoder):
            self.dtype = torch.float32
        elif no_bf16 or saved == "torch.float16":
            if name not in {"qwen", "tev"}:
                raise ValueError("This decoder needs a GPU with native bfloat16 support")
            self.dtype = torch.float16
        else:
            self.dtype = torch.bfloat16
        # Both Gemma releases nest their text tensors inside a multimodal model.
        # The text-only classes expect that same backbone directly under model.
        text_keys = {r"^model\.language_model\.": "model."} if name.startswith("gemma") else None
        base, info = cls.from_pretrained(
            source, revision=revision, dtype=self.dtype, output_loading_info=True,
            attn_implementation="sdpa", weights_only=True, key_mapping=text_keys,
        )
        if info["missing_keys"] or info["mismatched_keys"]:
            raise ValueError(f"Incomplete backbone: {info['missing_keys']}, {info['mismatched_keys']}")
        self.limit = base.config.max_position_embeddings
        if self.encoder:
            self.head = torch.nn.Linear(base.config.hidden_size, 1, bias=False).to(self.device)
            if checkpoint:
                self.head.load_state_dict(load_file(checkpoint / "head.safetensors"))
        base.to(self.device)
        if checkpoint:
            self.model = PeftModel.from_pretrained(base, checkpoint).eval()
        else:
            config = LoraConfig(r=rank, lora_alpha=rank * 2, target_modules="all-linear", bias="none")
            self.model = get_peft_model(base, config)

    def logits(self, row, keys, training=False):
        ids, positions = self.inputs(row, keys)
        if len(ids) > self.limit:
            raise ValueError(f"{row['id']} exceeds context; never truncate a merge condition")
        inputs = torch.tensor([ids], device=self.device)
        if self.encoder:
            hidden = self.model(input_ids=inputs).last_hidden_state[0, positions]
            return self.head(hidden.float()).squeeze(-1)
        # No loss on the instructions, facts or options. Only the next token
        # following the prompt contributes; no full sequence vocabulary tensor.
        logits = self.model(input_ids=inputs, logits_to_keep=1, use_cache=False).logits[0, -1].float()
        return logits if training else logits[self.letters[:len(keys)]]

    def save(self, folder, recipe):
        folder.mkdir(parents=True, exist_ok=False)
        self.model.save_pretrained(folder, save_embedding_layers=False)
        if self.encoder:
            save_file(self.head.state_dict(), folder / "head.safetensors")
        (folder / "recipe.json").write_text(json.dumps(recipe, indent=2))
