A kept validation transcript may be UTF-16 or UTF-8 that starts with a byte order mark, and `inf:work:report` carries it as selected.
A home without this change decodes only UTF-8 with no mark, so it refuses the transcript at verify; a computer that runs work refuses such a report in words before sending anything.
