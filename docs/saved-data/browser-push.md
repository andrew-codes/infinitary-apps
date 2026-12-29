# A paired browser's push address

`browsers/push.json` holds this computer's own push keys and,
for each paired browser that takes notifications,
its push address,
its two public values and when a notification last showed (`docs/browser-door.md`,
"Notifications").
The file names the data folder and the computer it was written for, and a build reads no browser from it anywhere else.
A file that is missing, unreadable or from another folder is replaced: the computer makes new keys, and each browser subscribes again when its page next opens.
An older build does not read or change it, so its browsers keep their notifications once the newer build is back.
