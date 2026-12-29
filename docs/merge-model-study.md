# Comparing merge models

`pnpm score:merge --study` compares models on the merge question, not the separate question that reads a direction's risk condition.
It uses the saved risk readings for every model,
counts every direction's words as permitting merges since it scores the answer alone,
the app's `mergeChoice` and the ordinary [merge scorer's metrics](decision-models.md).
It never substitutes another model after a failed call.
It runs behind Observe's development gate and writes new files outside the checkout, including a Markdown results page.
No app code loads the adapters, predictions or calibration files.

## Inputs

Run from the repository root with full history, dependencies installed and `D` set to an empty directory outside the checkout.
The [study manifest](../tests/fixtures/merge/README.md) fixes the splits, source history, questions and readings.

```sh
node scripts/merge-study.ts rebuild "$D"
for split in training development; do
  pnpm -s score:merge --study export --split "$split" --cases "$D/$split.jsonl" --out "$D/$split.json"
done
```

Only the training export contains targets.
The question contains the same options as the app; the state contains the card, files, directions and remaining merge facts, not votes, source commits, pair metadata or row identifiers.
The scorer uses the identifier outside the prompt to join predictions back to the original labels.
The training order groups the two cases from each commit and orders pairs by a seeded hash, so a smaller training set is a prefix of every larger one.
Development and frozen cases have different jobs: all selection and calibration use the former, only the final comparison uses the latter.

Use a fresh Python 3.12 or 3.13 environment with `scikit-learn==1.8.0` for the linear model and `torch==2.16.0`,
`transformers==5.27.1`,
`peft==0.22.0`,
`safetensors==0.8.0` and `jinja2==3.1.6` for neural models.
For training, prefer a CUDA GPU with native bfloat16 support and install `flash-linear-attention==0.6.2` for Qwen's gated attention.
On older CUDA GPUs without native bfloat16 arithmetic the encoders use float32, and Qwen3.5-4B and Tev1-4B use float16 backbones with float32 adapters.
Gemma and the larger decoders require native bfloat16 for GPU training.
The recipe records the backbone precision, so use the same hardware capabilities when reproducing a run.
`scripts/merge-study/model.py` pins the base model and tokenizer revisions.
A remote training machine needs only the Python scripts and the public `training.json` and `development.json` exports.
Keep the original cases, model-provider credentials and any private examples off that machine.

## Floors

`SYSTEM_ONE` is the address of an Ollama instance on loopback, for example `http://127.0.0.1:11434/v1/systemone`.
Use local weights only, with cloud inference disabled.
The linear model learns a shared logistic score for each offered option from the option description, the corresponding direction and action-specific TF-IDF terms from the state.

```sh
python scripts/merge-study/linear.py "$D/training.json" "$D/development.json" "$D/linear-logits.json"
pnpm -s score:merge --study scores --split development --cases "$D/development.jsonl" \
  --predictions "$D/linear-logits.json" --out "$D/linear-dev.json"
ollama pull tev1:4b
pnpm -s score:merge --study ollama --split development --cases "$D/development.jsonl" \
  --system-one "$SYSTEM_ONE" --model tev1:4b --out "$D/tev-dev.json"
```

## Select on development

The first comparison uses 500 cases per run, three learning rates and one checkpoint after each of three epochs.
Each run starts from the base with seed 42, reshuffles cases and options each epoch and accumulates gradients over eight cases per update.
Rank 16 LoRA adapters target all linear layers with alpha 32.
For a decoder, only the single token for the correct option's letter contributes to the loss.
ModernBERT-large and Ettin 400M instead use one bidirectional pass with a shared scalar head at the separator following each option, and cross-entropy over just those scores.
Tev1 is a lab comparison only: its [release license](https://huggingface.co/togethercomputer/Tev1-4B-experimental) is unfinished.
Do not distribute its weights or select it for serving.

```sh
for base in qwen gemma modernbert ettin tev; do
  for rate in 5e-5 1e-4 2e-4; do
    python scripts/merge-study/fit.py train "$base" "$D/training.json" "$D/development.json" \
      "$D/$base-$rate" --rate "$rate"
  done
done
pnpm -s score:merge --study rank --split development --cases "$D/development.jsonl" \
  "$D"/{qwen,gemma,modernbert,ettin}-*/*/development.json --out "$D/ranking.json"
pnpm -s score:merge --study rank --split development --cases "$D/development.jsonl" \
  "$D"/tev-*/*/development.json --out "$D/experimental.json"
```

Bring the development predictions back to the checkout's machine for `rank`.
For each checkpoint the scorer minimizes development cross-entropy over temperatures from 0.05 to 20, then rejects through the highest calibrated confidence of a wrong merge, including ties.
This works because the study projects ask by default: an abstention cannot create a new merge.
A merge attributed to the wrong direction still counts as wrong.
The ranking compares F1 at zero wrong development merges, breaking ties by accuracy and then checkpoint name.
A model that abstains on every case has zero recall, not a perfect score.

Keep the winning base, learning rate and epoch count fixed for the learning curve.
Reuse the 500-case checkpoint and run `fit.py train` with `--size 250`, `--size 1000` and `--size 2400` in separate output directories, using `--rate` and `--epochs` from the selected `recipe.json`.
Each checkpoint directory stores the adapter, the encoder head if applicable, the recipe and its development predictions.
Use `scores` as above with that checkpoint's `development.json` to save its calibration report.

## Local serving

Reload an encoder on the target machine and recalibrate there: even with the same weights, small numerical differences between devices can change the leading option.
The scorer requires a complete set of scores for the options each case actually offered.
After selection, export the frozen prompts as described below.

```sh
python scripts/merge-study/fit.py score "$CHECKPOINT" "$D/development.json" "$D/local-dev-logits.json"
pnpm -s score:merge --study scores --split development --cases "$D/development.jsonl" \
  --predictions "$D/local-dev-logits.json" --out "$D/local-dev.json"
python scripts/merge-study/fit.py score "$CHECKPOINT" "$D/held-out.json" "$D/logits.json"
pnpm -s score:merge --study scores --predictions "$D/logits.json" \
  --calibration "$D/local-dev.json" --out "$D/model-test.json"
```

For a decoder, point `LLAMA_CPP` at llama.cpp revision `cbe12fcefd4a7380bc3fafce8b91f6309e0f79f4`.
Keep the neural model environment above and add `numpy==2.5.5`, `requests==2.34.2`, `sentencepiece==0.2.3` and `protobuf==4.25.9`.
The script imports that checkout's `conversion` and `gguf-py` directly; its generic converter requirements pin older versions of PyTorch and Transformers that conflict with the training environment.
The converter folds the adapter into the text backbone and writes Q8_0 weights with the same choice prompt and single-token option labels as training.
The exported template ends with an empty Jinja expression so llama.cpp preserves the final newline before the answer.
Check the rendered prompt, not just its token count: a tokenizer can encode one newline and two newlines as distinct single tokens.
Use a distinct local name for each checkpoint and recalibrate the converted weights on development rather than borrowing the original adapter's confidence floor.

```sh
python scripts/merge-study/convert.py "$LLAMA_CPP" "$CHECKPOINT" "$D/model.gguf"
printf 'FROM ./model.gguf\nPARAMETER num_ctx 16384\n' > "$D/Modelfile"
ollama create "$MODEL" -f "$D/Modelfile"
pnpm -s score:merge --study ollama --split development --cases "$D/development.jsonl" \
  --system-one "$SYSTEM_ONE" --model "$MODEL" --out "$D/model-dev.json"
pnpm -s score:merge --study ollama --system-one "$SYSTEM_ONE" --model "$MODEL" \
  --calibration "$D/model-dev.json" --out "$D/model-test.json"
```

## Frozen comparison and results page

The default split is the 300 later cases.
For local Python scorers, export those prompts with `pnpm -s score:merge --study export --out "$D/held-out.json"` only after selection.
The Jev run requires `TYPESAFE_API_KEY` and incurs API charges; Haiku uses the Claude client.
Both remote paths accept only the public frozen split.
Jev uses the catalog confidence floor and ten seeded permutations of the options, with the same ordering as the local comparison in the first round.

```sh
pnpm -s score:merge --study jev --out "$D/jev-ten.json"
pnpm -s score:merge --study haiku --out "$D/haiku.json"
pnpm -s score:merge --study report "$D/jev-ten.json" "$D/model-test.json" \
  "$D/haiku.json" "$D/linear-dev.json" "$D/tev-dev.json" --out "$D/results.md"
```

Pass additional public model reports after the finalist to include their precision, recall, F1, exact accuracy, answer rate and wrong merges on the page.
The frozen gate requires a complete run with zero wrong merges, F1 and exact accuracy both strictly above the ten Jev runs' means, and every answer under one second locally.
The maximum includes the request and response for a decoder, or tokenization through reading back the scores for an encoder.
The JSON report also records the median, averaging the two middle durations for an even number of cases.
Only a failed 4B decoder gate calls for a second experiment with its larger sibling: `clef` for Qwen or `gemma12` for Gemma.
Report that conditional comparison separately; the same frozen cases no longer constitute an independent test of the decision to scale up.

For a separate diagnostic, use `--split diagnostic --readings FILE`, with the `rows[].readings` from the original merge scorer's `--split all` report.
It takes the benchmark's cases that name no account the merge would show,
and omits only the two twins whose table-row removal and runtime skip the named-test counts cannot reveal.
Never use the diagnostic to set a threshold.
Unlike the study splits, some diagnostic projects merge by default.
An abstention there can still result in a merge, so the merge count can exceed the number of answers.
For private testing use `--split private --cases FILE --readings FILE` on a local, offline model only.
A wording that exactly matches a labelled example in `tests/fixtures/merge/readings.jsonl` can use that reading under the direction's own ID in `rows[].readings`.
Keep private prompts and outputs local and outside the public results page.
