# The line-wait wake comes once per line, and only for a choice

INF-16813's approved plan, part quiet-line-wakes: on the measured day the first mate's line-wait wakes were 2,077 of about 3,000 characters each, one per waiting heavy run, 1,670 of them naming only tasks the captain had kept on that computer, and 1,125 of the turns they started ran no command.
The wake now comes once per computer's line, at most once in 30 minutes, and only when a task there can move to a computer with room and is not kept, or a run waits for disk space: a task or a disk hold its last wake did not name, or every task again once the captain answered the line's card.
Its facts drop the run it rode on (`run`), the running runs (`running`), every computer with room (`destinations`) and the kept tasks (`kept`), and keep the card, the movable tasks with their waits, priorities, destinations and what each move would wait for, the line's room (`lineRoom`) and a disk hold (`disk`).
Its opening names how many tasks can move instead of one run's wait, and the sentence for kept tasks becomes: Tasks the captain kept on this computer and the runs going there are not listed; read them with crew_status when you need them. You hear this line again only when a task not on this card can move, at most once every 30 minutes.
The sentences for a line with nothing that can move go, since such a line wakes nobody; a wake saved before this change that offered nothing is served one sentence telling the first mate to show no card.
The disk sentence names `disk.freeBytes` in place of `run.diskFreeBytes`.
The job bound's wake no longer comes for a heavy run still waiting in its line (`still waiting after 2h in its line`): the line's own wake tells the first mate when that task could move, and a running run past the bound keeps its wake.
Its home is the `line-wait` wake. The fixed context is unchanged, since a wake is not part of it.
