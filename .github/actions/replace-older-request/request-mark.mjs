import { createHash } from "node:crypto";

/**
 * The name a check request is known by: a hash of its branch and the inputs that choose what it checks. The replace
 * step marks each run with it, and the phone and Android repeat guard (scripts/phone-repeat-request.ts) finds an
 * earlier run of the same request by it, so both name a request the same way.
 *
 * `selection` is the run's inputs as `toJSON(inputs)` gives them; `leaveOut` lists, separated by spaces, inputs that
 * never change what the request checks. GitHub leaves an unset input with no default out of inputs, so an empty one
 * reads as the same request.
 */
export function requestMark(check, ref, selection, leaveOut = "") {
  const leftOut = new Set(leaveOut.split(/\s+/).filter(Boolean));
  const set = Object.keys(selection)
    .sort()
    .filter((name) => !leftOut.has(name) && selection[name] !== "" && selection[name] !== null);
  // Every check reads a base of main from origin/main, so both spellings compare with one commit.
  const read = (name) => (name === "base" && selection[name] === "main" ? "origin/main" : selection[name]);
  const key = JSON.stringify([ref, set.map((name) => [name, read(name)])]);
  return `${check}-request-${createHash("sha256").update(key).digest("hex")}`;
}
