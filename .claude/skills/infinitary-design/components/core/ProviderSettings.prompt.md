A setting that several providers each take in their own way is one control the person sets once, never one control per provider.
Each provider's adapter maps the setting to that provider's own field where one exists, and the view says plainly where one does not.
Settings → Intelligence → Live voice's **How it sounds** is the first built this way (`src/renderer/src/settings/LiveVoiceStyle.tsx`, `docs/live-voice/how-it-sounds.md`).

**What the controls are.**
A few named steps, never a slider of a provider's raw number: Slower, Standard and Faster, not 0.85.
Standard is always one of them and always sends exactly what the app sent before the setting existed, so a person who never touches it notices nothing.
A choice that differs per model, such as a voice, sits in one `<select>` listing that model's own options, with the one used before first and marked standard.
Each option says what tells it apart in a few words after a wide space (an em space), never a dot: a style word or the languages it speaks, in the person's language (`Intl.DisplayNames` for a language tag).

**The rows.**
A `fieldset` that starts under the picked row's name, its `legend` at `--text-xs`, weight 500, `--fg-2`, with an `InfoMark` beside it that says when a change takes effect.
Each setting is one row: its label at `--text-xs` / `--fg-2`, then the control, `GroupedPills` for the steps and the Settings select style for a list.
A change is written as soon as it is picked, with no Save.

**Hearing a choice.**
Where a choice is a sound, one small secondary button right after its control plays it: **Hear it** beside Voice (`src/renderer/src/settings/HearVoice.tsx`, `docs/live-voice/hear-it.md`).
It becomes **Stop** while it plays, and stays in the tab order, `off`, while the provider is asked.
One `--text-xs` line under the row says what is being asked or, in `--warn`, why nothing played, and takes no room otherwise.
What it uses sits on the group's `InfoMark`, never in a line of its own.

**The notes.**
Under the rows, one `--text-xs` / `--fg-3` line for each setting the picked model takes only approximately ("is asked for in its instructions and may drift", shown only away from Standard) or not at all ("has no setting for how long it waits"), naming the model.
A setting the provider refused gets one `--warn` line naming the provider, the settings it refused and the model, saying the calls use Standard and that changing any setting there tries it again, since a choice already made sends nothing.

**The keys.**
Every control is in the tab order; the pills move with the arrow keys as `GroupedPills` does, and the select opens with Space or Enter.
The whole fieldset is disabled while the pick is being changed.

```jsx
<fieldset><legend><span>How it sounds</span><InfoMark words="A change reaches a call at its next pause." /></legend>
  <div><span>Voice</span><select><option>Marin (standard)</option><option>Cinder</option></select><Button size="sm" variant="secondary">Hear it</Button></div>
  <div><span>Pace</span><GroupedPills htmlName="live-voice-pace" value="standard" options={[{value:"slower",label:"Slower"},{value:"standard",label:"Standard"},{value:"faster",label:"Faster"}]}/></div>
  <div><span>Wait before answering</span><GroupedPills htmlName="live-voice-wait" value="standard" options={[{value:"standard",label:"Standard"},{value:"longer",label:"Longer"}]}/></div>
  <span>GPT-Live 1.2 has no setting for how long it waits, so Wait before answering does not change it.</span>
</fieldset>
```
