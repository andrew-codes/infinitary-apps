# Adding, joining and updating a computer

Every line said while a computer is added, updated or removed over Remote Login, and each refusal's two lines, is a saved fact (`remoteLoginSaid` in `src/shared/remoteLogin.ts`).
`remoteLoginWords` words the same facts in the language the process speaks, for a window, and `remoteLoginEnglish` in English, for what a model reads.

- A step's `device_setup` or `device_update` event keeps the English as `text` and the fact as `said` (`remoteLoginLineFacts`),
  so Activity and Settings,
  Devices word it in the reader's language,
  and a window on another computer names the first mate's computer where the line says this computer (`placesAs`).
- A refusal (`RemoteLoginRefusedError`) answers the window with its `lines` in the language the core speaks,
  keeps its facts as `said` for the update card,
  and tells the first mate its `english` when an add began on the first mate's card.
- The line that a computer joined is a fact too (`deviceJoinedSaid` in `src/shared/deviceJoined.ts`),
  one whole message for each way it reached this computer,
  since `placesAs` renames only a blank one level deep.
- A command to run there, such as the one that keeps a Linux user's work running after they log out, stays as written.
- The packages a Linux computer lacks are one list fill in English and in the language the core spoke when it was refused; a reader in a third language reads the English list.
- The joining screen at first launch and its link refusals word their messages in the window's language,
  with computer and this computer written into each message rather than filled in English (`viewWords.ts`,
  `JoinAnotherMac.tsx`).
