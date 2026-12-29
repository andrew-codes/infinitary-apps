"""TF-IDF baseline for varying choices. Input comes from score:merge --study export."""

import argparse
import json
import re
import time
from pathlib import Path

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression


def documents(row):
    state = row["state"]
    directions = {d["id"]: d for d in json.loads(state["applicable_directions"])}
    # A case-only feature would cancel when ranking options with one linear model.
    # Interact the case terms with the action and pair each option with its direction.
    words = re.findall(r"\w+", json.dumps(state))
    for key, description in row["criteria"].items():
        action, _, ref = key.partition(":")
        direction = json.dumps(directions.get(ref, {}))
        yield f"{description} {direction} " + " ".join(f"{action}_{w}" for w in words)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("training", type=Path)
    parser.add_argument("evaluation", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    training = json.loads(args.training.read_text())
    evaluation = json.loads(args.evaluation.read_text())
    if training["split"] != "training" or evaluation["split"] == "training":
        raise ValueError("Train only on the training export and evaluate on a separate split")
    rows = training["rows"]
    vectorizer = TfidfVectorizer(ngram_range=(1, 2), min_df=3, sublinear_tf=True)
    x = vectorizer.fit_transform(doc for row in rows for doc in documents(row))
    y = [key == row["expected"] for row in rows for key in row["criteria"]]
    classifier = LogisticRegression(C=10, class_weight="balanced", max_iter=500, random_state=42)
    classifier.fit(x, y)
    results = []
    for row in evaluation["rows"]:
        start = time.perf_counter()
        logits = classifier.decision_function(vectorizer.transform(documents(row)))
        scores = dict(zip(row["criteria"], logits.tolist(), strict=True))
        results.append({"id": row["id"], "scores": scores, "ms": (time.perf_counter() - start) * 1000})
    with args.out.open("x") as output:
        json.dump({"model": "tfidf-logistic", "hash": evaluation["hash"], "rows": results}, output, allow_nan=False)


if __name__ == "__main__":
    main()
