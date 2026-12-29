A card action may carry `advise: true`: the Advise button the home adds to a reviewer's own Review finding card, left of its default.
Pressing it sends the card's `act` like any action, and the home starts advice on the review's findings, answers nothing and takes the card off the stack until the advice is in, as a Critique press does; `awayCardId` names the card meanwhile on the task the findings are about, and on its review while that is open.
A view that has the change never presses it by itself and never offers it in a swipe; an older view draws it as an ordinary button, and an older phone's swipe may press it, which starts the advice and answers nothing.
The review model menu reads it like Critique (`inf:cards:review-models`), and a listed model may be tagged `reviewed`, the reviewer's own; an older window leaves that tag out.
A task's work posture may carry `advice`, with an optional `model`: advice on its review's findings runs, on that model once one took it.
A view that has the change names the advice on the task's row; an older view reads the posture's state and reason alone.
A task's model reason and model choice (`TaskDetail.modelReason`, `TaskDetail.modelChoice`) may carry `advice: true`: the work is advice on a review's findings, which avoids the reviewer's provider first and the builder's after it.
An older window leaves it out and words the advice as an ordinary review, naming the builder's provider.
