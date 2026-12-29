import { GITHUB_COM } from "@shared/forge";
import type { HomeForges } from "../forge/homeForges";
import type { GithubGatewayService } from "../orchestrator/githubGateway";
import { type AppPaths, crewmateCardPicturesDir, crewmateShareDir } from "../paths";
import { personalPanelFolders } from "../personal/offPanelInventory";
import { keepPictureFile } from "../pi/cardImages";
import type { Runbooks } from "../runbooks/runbooks";
import { releaseSource } from "../update/releaseSource";
import type { ShareHost } from "./shareCommand";
import type { DraftHost } from "./shareDraft";
import { ShareGitHub } from "./shareGitHub";

/** The home's readings behind `infinitary-share-axi` (docs/listing-share.md), each from its owner. */
export function homeShareHost(parts: {
  paths: AppPaths;
  /** The person's panels' workspace. */
  workspaceDir: string;
  builtinRunbooksDir: string;
  runbooks: Pick<Runbooks, "list">;
  forgeSignIns: Pick<HomeForges["signIns"], "isSignedIn" | "loginOf">;
  accountForge: HomeForges["accountForge"];
  githubGateway: Pick<GithubGatewayService, "keepShare" | "shareOf" | "finishShare">;
  held: DraftHost["held"];
  now: () => number;
}): ShareHost {
  const { paths, githubGateway } = parts;
  return {
    registry: releaseSource.repository,
    builtinRunbooksDir: parts.builtinRunbooksDir,
    held: parts.held,
    now: parts.now,
    github: () => {
      const api = parts.forgeSignIns.isSignedIn(GITHUB_COM)
        ? parts.accountForge(GITHUB_COM).api
        : undefined;
      return api ? new ShareGitHub(api) : undefined;
    },
    login: () => parts.forgeSignIns.loginOf(GITHUB_COM) ?? undefined,
    items: async () => [
      ...(await personalPanelFolders(parts.workspaceDir)).map(({ id, title, folder }) => ({
        kind: "panel" as const,
        id,
        name: title,
        folder,
      })),
      ...parts.runbooks
        .list()
        .filter((book) => book.source === "personal" && !book.error)
        .flatMap(({ id, name, path }) =>
          path ? [{ kind: "runbook" as const, id, name, folder: path }] : [],
        ),
    ],
    root: (taskId) => crewmateShareDir(paths, taskId),
    keepPicture: (taskId, file) =>
      keepPictureFile(file, { dir: crewmateCardPicturesDir(paths, taskId), taskId })?.src,
    keep: (taskId, share) => githubGateway.keepShare(taskId, share),
    shareOf: (taskId) => githubGateway.shareOf(taskId),
    finish: (taskId) => githubGateway.finishShare(taskId),
  };
}
