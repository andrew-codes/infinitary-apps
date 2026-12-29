import { type ForgesView, forgeSignInViewSchema, forgesViewSchema } from "@shared/forges";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

// Several accounts on one code host (docs/forge.md, "Several accounts on one
// host"; `forge-accounts`): a view from before reads one sign-in per host, so
// it is answered and pushed each host's first account alone, without `key`
// and `user`; a view naming the change reads every account.
it("shows a view without the change each host's first account alone", async () => {
  const personal = {
    host: "github.com",
    key: "github.com",
    user: "583231",
    name: "GitHub",
    login: "octo",
    state: "ok" as const,
    projects: 2,
    since: 1_000,
  };
  const work = {
    ...personal,
    key: "github.com+a1b2c3d4e5f60718",
    user: "7310442",
    login: "octo-work",
    projects: 1,
    since: 500,
  };
  const gitlab = {
    host: "gitlab.com",
    name: "GitLab",
    login: "octo",
    state: "ok" as const,
    projects: 1,
    since: 2_000,
  };
  const view: ForgesView = {
    signIns: [work, personal, gitlab],
    hosts: [
      { host: "github.com", name: "GitHub" },
      { host: "gitlab.com", name: "GitLab" },
    ],
    flow: null,
    ended: null,
  };
  const at = await home({
    dispatch: (async (channel) => {
      if (channel === "inf:forges:list") return view;
      throw new Error("Unexpected request");
    }) as CoreDispatch,
  });
  const grant = await at.join();
  const older = await connectClient(grant, { changes: ["forge-commit-identity"] });
  const current = await connectClient(grant, {
    changes: ["forge-commit-identity", "forge-accounts"],
  });
  const olderView = forgesViewSchema.extend({
    signIns: forgeSignInViewSchema.omit({ key: true, user: true }).strict().array(),
  });
  const { key: _key, user: _user, ...firstAlone } = personal;
  const firstAccounts = { ...view, signIns: [firstAlone, gitlab] };

  expect(olderView.parse(await older.invoke("inf:forges:list", []))).toEqual(firstAccounts);
  expect(await current.invoke("inf:forges:list", [])).toEqual(view);
  at.events.emit("inf:forges", view);
  const pushed = await older.push((push) => push.channel === "inf:forges");
  expect(olderView.parse(pushed.payload)).toEqual(firstAccounts);
  expect((await current.push((push) => push.channel === "inf:forges")).payload).toEqual(view);
  await older.close();
  await current.close();
});
