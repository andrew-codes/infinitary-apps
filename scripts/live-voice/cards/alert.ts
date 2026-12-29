import type { ReplayCard } from "../calls.ts";

// Past CARD_NOTE_CHARS, with what Close does only in the section the note leaves out (INF-17106).
export default {
  title: "A test key in the repository tripped a secret alert",
  body: [
    "<p>No, there is no problem: the key the alert found is one the tests make up, and it opens nothing. It never reached a real service, and nobody outside this repository can use it.</p>",
    "<p>Repo rule: this touches only how this repository handles its own alerts, not the app.</p>",
    "<h3>What the alert points at</h3>",
    "<p>GitHub's secret scanning flagged a private key in tests/fixtures/signing/test-key.pem, added three weeks ago with the signing tests. The key is made fresh for the fixture, signs only the test app inside a throwaway folder, and was never uploaded to any account. The same file has sat in the repository since then without any other alert. The scan read it as a real key because the file has a real key's shape, which is the point of the fixture: the signing tests must read a key in that exact shape.</p>",
    "<h3>What I changed</h3>",
    "<p>Nothing in the code. I checked that no other file holds the same key, that no release step reads tests/fixtures, and that the key appears in no workflow log. The signing tests still pass with the fixture where it is, so moving or renaming it would only break them for no gain.</p>",
    "<h3>Closing the alert</h3>",
    "<p>You can close it as used in tests. Close it as used in tests marks this alert closed on GitHub with the reason used in tests, so the security tab stops counting it. Closing it is a write to the repository's security settings, so it waits for your click. Leave it open keeps it on the security tab, where it shows as open until someone closes it.</p>",
    "<details><summary>What I checked</summary><p>I searched every branch for the key's fingerprint and found it only in the fixture. I read the last thirty workflow runs' logs for it and found nothing. I confirmed with the signing tests that the fixture is read only inside their own folder. Two other open alerts point at keys in the docs' examples; they are their own task and stay open.</p></details>",
  ].join(""),
  actions: [
    { id: "leave", label: "Leave it open" },
    { id: "close", label: "Close it as used in tests", default: true },
    { id: "decline", label: "Decline", declines: true },
  ],
} satisfies ReplayCard;
