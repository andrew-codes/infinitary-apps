"""Fit one merge-study learning rate, or evaluate a saved checkpoint offline."""

import argparse
import json
import random
import time
from pathlib import Path

import torch
from transformers import set_seed

from model import BASES, Ranker


SEED = 42
RATES = (5e-5, 1e-4, 2e-4)
SIZES = (250, 500, 1000, 2400)


def read(path, splits):
    data = json.loads(path.read_text())
    if data["split"] not in splits:
        raise ValueError(f"Expected an export from {splits}")
    for row in data["rows"]:
        if data["split"] == "training":
            if row["expected"] not in row["criteria"]:
                raise ValueError("Training target not offered")
        elif "expected" in row:
            raise ValueError("Evaluation inputs must not contain targets")
    return data


@torch.inference_mode()
def score(ranker, recipe, evaluation, output):
    ranker.model.eval()
    results = []
    for row in evaluation["rows"]:
        start = time.perf_counter()
        keys = list(row["criteria"])
        logits = ranker.logits(row, keys).tolist()
        scores = dict(zip(keys, logits, strict=True))
        results.append({"id": row["id"], "scores": scores, "ms": (time.perf_counter() - start) * 1000})
    with output.open("x") as f:
        json.dump({"model": recipe["id"], "hash": evaluation["hash"], "rows": results}, f, allow_nan=False)


def fit(args):
    train = read(args.training, {"training"})
    dev = read(args.development, {"development"})
    rows = train["rows"][:args.size]
    if len(rows) != args.size or len(dev["rows"]) != 300:
        raise ValueError("Incomplete study splits")
    if args.out.exists():
        raise ValueError("Choose a new run directory")
    args.out.mkdir(parents=True)
    set_seed(SEED)
    rng = random.Random(SEED)
    ranker = Ranker(args.base, args.rank)
    ranker.model.activation_checkpointing_enable(activation_checkpointing_kwargs={"use_reentrant": False})
    params = [p for p in ranker.model.parameters() if p.requires_grad]
    if ranker.encoder:
        params.extend(ranker.head.parameters())
    optimizer = torch.optim.AdamW(params, lr=args.rate)
    started = time.monotonic()
    for epoch in range(1, args.epochs + 1):
        ranker.model.train()
        rng.shuffle(rows)
        for i in range(0, len(rows), 8):
            batch = rows[i:i+8]
            optimizer.zero_grad(set_to_none=True)
            for row in batch:
                keys = list(row["criteria"])
                rng.shuffle(keys)
                index = keys.index(row["expected"])
                target = index if ranker.encoder else ranker.letters[index]
                logits = ranker.logits(row, keys, training=True)
                loss = torch.nn.functional.cross_entropy(logits, torch.tensor(target, device=ranker.device))
                (loss / len(batch)).backward()
            torch.nn.utils.clip_grad_norm_(params, max_norm=1.0, error_if_nonfinite=True)
            optimizer.step()
            if i % 80 == 0:
                print(f"epoch={epoch} cases={i + len(batch)} seconds={time.monotonic()-started:.1f}", flush=True)
        name = f"{args.base}-n{args.size}-r{args.rank}-lr{args.rate:g}-e{epoch}"
        recipe = dict(id=name, base=args.base, revision=BASES[args.base][1], seed=SEED, rank=args.rank,
                      dtype=str(ranker.dtype), size=args.size, rate=args.rate, epochs=epoch,
                      training=train["hash"], development=dev["hash"])
        checkpoint = args.out / name
        ranker.save(checkpoint, recipe)
        score(ranker, recipe, dev, checkpoint / "development.json")
        print(f"{name} complete in {time.monotonic()-started:.1f}s", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    train = actions.add_parser("train")
    train.add_argument("base", choices=BASES)
    train.add_argument("training", type=Path)
    train.add_argument("development", type=Path)
    train.add_argument("out", type=Path)
    train.add_argument("--size", type=int, choices=SIZES, default=500)
    train.add_argument("--rate", type=float, choices=RATES, required=True)
    train.add_argument("--epochs", type=int, choices=(1, 2, 3), default=3)
    train.add_argument("--rank", type=int, choices=(16, 32), default=16)
    predict = actions.add_parser("score")
    predict.add_argument("checkpoint", type=Path)
    predict.add_argument("evaluation", type=Path)
    predict.add_argument("out", type=Path)
    args = parser.parse_args()
    if args.action == "train":
        fit(args)
    else:
        evaluation = read(args.evaluation, {"development", "held-out", "diagnostic", "private"})
        recipe = json.loads((args.checkpoint / "recipe.json").read_text())
        if BASES[recipe["base"]][1] != recipe["revision"]:
            raise ValueError("Checkpoint needs a different base revision")
        ranker = Ranker(recipe["base"], recipe["rank"], args.checkpoint)
        score(ranker, recipe, evaluation, args.out)


if __name__ == "__main__":
    main()
