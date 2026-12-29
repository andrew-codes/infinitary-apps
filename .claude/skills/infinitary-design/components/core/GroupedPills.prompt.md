Equal pills in a grouped track.
Selected and unselected share height, padding, radius, and a 1px border; only fill and color change.
```jsx
<GroupedPills name="Delivery" htmlName="delivery-nimbus" value="direct-pr" options={[{value:"direct-pr",label:"direct PR"},{value:"local-only",label:"local only"}]} onChange={setDelivery}/>
```

A choice that cannot change now passes `off` with a `note` saying why, as Button does: the track dims at 0.4, Tab still reaches the chosen pill and the arrows the others, and the note shows on rest and is each pill's description.
Use it in place of `disabled` where the person needs the reason, or while a press runs, since `disabled` drops the focus an arrow just moved.

Several at once: `GroupedChecks` draws the same track with a checkbox in each pill, any number chosen, as Automation's weekdays are.
```jsx
<GroupedChecks name="Days" values={["0"]} options={[{value:"1",label:"Mon",ariaLabel:"Monday"},{value:"0",label:"Sun",ariaLabel:"Sunday"}]} onChange={setDays}/>
```
