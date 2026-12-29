/** What a mount's owner hears as each of its documents is born and drawn, and how one is born. */
export type FrameBirthSpec = {
  /**
   * Initialized, positive drawing at the reported viewport width, not
   * document birth. `held` when the page drew held (a card's page before it
   * is shown, `activate`): its scripts and animations have not started.
   */
  onDrawn?: (height: number, width: number, held: boolean) => void;
  /**
   * A new document of the mount posted `ready` and has been sent nothing
   * yet: what its process must hold before the host's first message.
   */
  onReady?: () => void;
  /** A new document of the mount was born (its bridge posted `ready`), and holds what it was born into. */
  onBorn?: () => void;
  /**
   * Each document of the mount rebuilds its accessibility tree where the
   * host's engine would keep it stale: `initialize`'s `rebuildAccessibility`
   * (bridge.ts).
   */
  rebuildsAccessibility?: boolean;
};
