What a setting's few words leave out, one rest away: a 14 px Lucide `info` circle beside the setting's name.
```jsx
<SettingRow title="Hooks" titleTag={<InfoMark words="Hooks run on every model. A hook can stop a call or fail its result. …" />} description="Run your own Claude Code hooks before and after each crewmate call." />
<InfoMark words="Takes it off this list. Its folder and finished tasks stay." />
```
A row says at most one short line in the open, and only what a person needs to choose: a title that says it all has none.
The rest goes in the mark: how it works, its limits, where it applies.
Never behind a mark: a warning, a refusal, a state that changed, what a press deletes or shares, or a step to take before acting.

It draws in the quiet text color, `--space-2` after the name, stroke 1.75.
Its words show in the app's label on rest, the pointer's or the keyboard's focus (readme, "Facts shown on rest"); it is a Tab stop, and its accessible name is the same words, so nothing is lost to a screen reader.
It is a mark, not a button: a click does nothing more.
One mark to a name, never two in a row's words, and never one that repeats the line beside it.
