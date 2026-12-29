# Panel and runbook registry

This branch lists the panels and runbooks people share for [Infinitary](https://github.com/infinitary-labs/infinitary-apps).
It holds only `listings/`, one small file for each shared item, `index.json`, made from them for the app to read, `details.json`, what each item holds, `adds.json`, about how often each was added, this page, and at times `checked.json`, the days a nightly check last looked at each item.
Each item's files stay in its author's own public GitHub repository; a listing names one exact commit of them.

`index.json` needs no sign-in: <https://raw.githubusercontent.com/infinitary-labs/infinitary-apps/registry/index.json>

## List a panel or runbook

1. Put it in a public GitHub repository of your own, with its licence in a `LICENSE` file beside it.
   The review reads every file, so each is text or a picture, and the text holds at most 300,000 characters.
   A picture is a still PNG, JPEG, GIF or WebP, at most 2000 pixels on its long side, 3.7 million pixels or so and 500 KB; at most 20.
   A panel can bring pictures of itself, `preview-dark.png` and `preview-light.png`, at the top of its folder.
   Each is a still PNG exactly 640 pixels wide, at most 300 KB, in sRGB colors, with no color profile or other hidden details such as an author or a place, and shows what the panel draws with made-up values.
   A panel without them is still listed.
2. Fork this repository and make a branch from `registry`, not from `main`.
3. Add one file, `listings/<id>.json`:

   ```json
   {
     "id": "tokyo-clock",
     "kind": "panel",
     "name": "Tokyo clock",
     "description": "The time in Tokyo, beside your own.",
     "author": "your-github-login",
     "repository": "https://github.com/your-github-login/tokyo-clock",
     "repositoryId": 123456789,
     "license": "MIT",
     "versions": [{ "version": "1.0.0", "commit": "<the commit's 40 characters>", "listedOn": "2026-12-24" }]
   }
   ```

   `repositoryId` is the number `id` in `https://api.github.com/repos/<you>/<repository>`.
   `folder` names the folder that holds it, when it is not at the repository's top.
4. Open one pull request with one commit, into the `registry` branch, from the account that owns the repository.
5. Accept the [Contributor License Agreement](https://github.com/infinitary-labs/infinitary-apps/blob/main/CLA.md) once, as the pull request's comment asks.

GitHub checks it with the app's own add checks and an automated review reads every file and looks at every picture.
When both pass it is listed, with no person in between. When either refuses, a comment says why. Taking a listing back needs no review.
Reply `/appeal` to ask a maintainer to look.

## Change or take back a listing

A new version is a pull request that adds one entry at the end of `versions`. Listed versions never change.
To take a listing back, add `"withdrawn": {"reason": "author"}` and nothing else.

## Report one

[Open a listing report](https://github.com/infinitary-labs/infinitary-apps/issues/new?template=listing-report.yml).
A harmful listing is withdrawn, and `index.json` says so.
A picture that is wrong or should not be shown can be reported too; a maintainer can take it down and leave the panel listed.
