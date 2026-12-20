A kept validation transcript that starts with a byte order mark (UTF-16 or UTF-8 with a mark) is carried in `inf:work:report` as selected.
A home without this change reads only UTF-8 with no mark, so it refuses such a transcript at verify; plain UTF-8 reaches it as before.
A computer that runs work stops a report whose kept transcript starts with a mark in words, before sending anything, when its home lacks the change.
