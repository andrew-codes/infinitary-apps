import {
  type CardLinkView,
  LINK_PREVIEW_WAIT_MS,
  type LinkPost,
  type ShareChoices,
  type ShareLook,
} from "@shared/cardLinks";
import * as m from "@shared/i18n/messages.generated";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { Switch } from "../../design";

/**
 * Preview in posts and chats (docs/card-links.md, "Preview in posts and chats"): the exact picture and title a post
 * would show for the link, drawn on the first mate's computer from the finished copy, and the switch that turns them
 * off. The press that sends the card names the picture shown here, so nothing else can leave as the link's preview.
 */

/** How long typing rests before the picture is drawn again. */
const TYPING_MS = 250;

type Offered = Extract<LinkPost, { offered: true }>;

export type SharePostsState = {
  shown: Offered | null;
  on: boolean;
  /** The preview now shown for the link, while the switch is on. */
  id: string | undefined;
  toggle: (on: boolean) => void;
  /**
   * What a press sends: the choices, the card's version and the preview shown, once the picture has caught up with
   * them. A press can come before it does, such as right after a name is typed, and would otherwise make a link with
   * no preview; one that never catches up holds the press no longer than Create link waits to send it.
   */
  settled: () => Promise<{
    choices: ShareChoices | null;
    digest: string | undefined;
    post: string | undefined;
  }>;
};

/** What a post would show for these choices, asked again as they, the card or the link change. */
export function useSharePosts(
  cardId: string,
  choices: ShareChoices | null,
  facts: { digest: string | undefined; linkId: string | undefined; look: () => ShareLook },
): SharePostsState {
  const [shown, setShown] = useState<Offered | null>(null);
  const [on, setOn] = useState(true);
  const [switches, setSwitches] = useState(0);
  const asked = useRef(0);
  const look = useRef(facts.look);
  look.current = facts.look;
  const wanted =
    choices && facts.digest
      ? JSON.stringify([choices, facts.digest, facts.linkId, switches])
      : undefined;
  const latest = useRef({ choices, digest: facts.digest, wanted });
  latest.current = { choices, digest: facts.digest, wanted };
  /** What the picture shown was asked for; undefined before the first answer and while the switch is being saved. */
  const answered = useRef<string | undefined>(undefined);
  const id = useRef<string | undefined>(undefined);
  const waiting = useRef<(() => void)[]>([]);
  useEffect(() => {
    const at = ++asked.current;
    if (!wanted) return;
    const answer = (offered: Offered | null) => {
      if (at !== asked.current) return;
      setShown(offered);
      if (offered) setOn(offered.on);
      answered.current = wanted;
      id.current = offered?.id;
      if (latest.current.wanted !== wanted) return;
      for (const go of waiting.current.splice(0)) go();
    };
    const timer = setTimeout(
      () => {
        const { choices: now } = latest.current;
        if (!now) return;
        window.infinitary.cardLinks.post(cardId, now, look.current()).then(
          (post) => answer(post.offered ? post : null),
          // A first mate's computer older than previews has no such door; its links show the picture all links share.
          () => answer(null),
        );
      },
      answered.current === undefined ? 0 : TYPING_MS,
    );
    return () => clearTimeout(timer);
  }, [cardId, wanted]);
  return {
    shown,
    on,
    id: on ? shown?.id : undefined,
    toggle: (next) => {
      setOn(next);
      // An answer still on its way was asked with the switch as it stood.
      asked.current += 1;
      answered.current = undefined;
      window.infinitary.cardLinks
        .postSwitch(next)
        .catch(() => setOn(!next))
        .then(() => setSwitches((count) => count + 1));
    },
    settled: async () => {
      const caughtUp = () => answered.current === latest.current.wanted;
      if (!caughtUp())
        await new Promise<void>((done) => {
          waiting.current.push(done);
          setTimeout(done, LINK_PREVIEW_WAIT_MS);
        });
      const { choices: now, digest } = latest.current;
      return { choices: now, digest, post: caughtUp() ? id.current : undefined };
    },
  };
}

/** Whether Update link would change what the link shows in posts: add the preview shown here, or take one away. */
export function postsOwed(
  { shown, id }: SharePostsState,
  link: Pick<CardLinkView, "preview">,
): "add" | "remove" | undefined {
  if (!shown) return undefined;
  if (id) return link.preview === "kept" ? undefined : "add";
  return link.preview ? "remove" : undefined;
}

const QUIET: React.CSSProperties = {
  margin: 0,
  fontSize: "var(--text-sm)",
  color: "var(--fg-3)",
  lineHeight: "var(--leading-body)",
};

function sentence(shown: Offered, on: boolean): string {
  if (!on) return m.cardSharePostsOff();
  if (shown.sealed === "scripts") return m.cardSharePostsScripts();
  if (shown.sealed === "failed") return m.cardSharePostsFailed();
  return m.cardSharePostsOn();
}

export function SharePosts({
  posts,
  link,
}: {
  posts: SharePostsState;
  link: Pick<CardLinkView, "preview"> | null;
}) {
  const { shown, on, toggle } = posts;
  if (!shown) return null;
  const owed = link ? postsOwed(posts, link) : undefined;
  return (
    <section
      data-share-posts={shown.sealed ?? "own"}
      style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}
    >
      <Switch label={m.cardSharePosts()} checked={on} onChange={toggle} />
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "var(--space-2) var(--space-4)",
          alignItems: "flex-start",
        }}
      >
        <figure
          style={{
            flex: "0 1 440px",
            minWidth: 0,
            margin: 0,
            border: "1px solid var(--line-1)",
            borderRadius: "var(--radius-m)",
            overflow: "hidden",
            background: "var(--bg-1)",
          }}
        >
          <img
            src={`data:image/jpeg;base64,${shown.picture}`}
            alt={m.cardSharePostsPicture({ title: shown.title })}
            width={1200}
            height={630}
            style={{ display: "block", width: "100%", height: "auto" }}
          />
          <figcaption
            dir="auto"
            style={{ display: "grid", gap: 2, padding: "var(--space-2) var(--space-3)" }}
          >
            <span
              data-share-posts-title=""
              style={{ fontSize: "var(--text-sm)", color: "var(--fg-1)" }}
            >
              {shown.title}
            </span>
            <span style={QUIET}>{shown.description}</span>
          </figcaption>
        </figure>
        <div
          style={{
            flex: "1 1 220px",
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-2)",
          }}
        >
          {owed ? (
            <p data-share-posts-owed={owed} style={{ ...QUIET, color: "var(--fg-1)" }}>
              {owed === "add" ? m.cardSharePostsAdd() : m.cardSharePostsRemove()}
            </p>
          ) : null}
          {/* The sentence is about the link as Update link would leave it, so it is untrue while the link holds a preview. */}
          {owed === "remove" ? null : (
            <p data-share-posts-says="" style={QUIET}>
              {sentence(shown, on)}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
