# Discord integration

The integration kind list admits `discord`: one row per Discord bot the person connects, which a row of the integrations view may carry with its `discord` facts (application, Message Content, servers and the owning team).
`inf:integrations:discord` adds a bot from its token, keeps a new token for a row Discord signed out, or records which team member is the person; its answer never carries the token.
A newer home leaves Discord's rows and its addable entry out of the integrations view for a view that does not list this change, since that view's strict view knows no such kind.
A view whose home does not list this change gets no Discord entry in `addable`, so it never offers Discord's setup or sends `inf:integrations:discord`.
