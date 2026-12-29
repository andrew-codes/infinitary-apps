import * as m from "@shared/i18n/messages.generated";
import { englishOf, wordSaid } from "@shared/i18n/said";
import type { MacPrompt as Prompt } from "@shared/macosQuestions";
import { macosQuestionSaid } from "@shared/macosQuestionWords";
import { screenSharingHost } from "@shared/thisMac";
import { useCallback, useEffect, useRef, useState } from "react";
import { useShellStore } from "../app/store";
import { Button } from "../design";
import { thisDesktop } from "../design/core/desktop";

/** Only a live read can offer Stop. A task's older timeline lines outlive its command. */
export function MacPrompt({ task }: { task?: { id: string } }) {
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const read = useLatestRead(
    useCallback(async () => {
      const answer = await window.infinitary.devices.macPrompt?.(task?.id).catch(() => null);
      return () => setPrompt(answer ?? null);
    }, [task]),
  );
  if (!prompt) return null;
  return <PromptRow prompt={prompt} read={read} {...(task ? { taskId: task.id } : {})} />;
}

/** Settings, Devices: each Mac whose macOS question still stands, also after its task's program ended. */
export function MacQuestions() {
  const [questions, setQuestions] = useState<readonly Prompt[]>([]);
  const read = useLatestRead(
    useCallback(async () => {
      // A first mate on an older version answers no such list.
      const answer = await window.infinitary.devices.macQuestions?.().catch(() => []);
      return () => setQuestions(answer ?? []);
    }, []),
  );
  useEffect(() => window.infinitary.devices.onResources?.(() => void read()), [read]);
  return questions.map((prompt) => (
    <PromptRow key={prompt.computerId ?? ""} prompt={prompt} read={read} />
  ));
}

/** Reads now and whenever the window comes back to the front; a read a later one passed changes nothing. */
function useLatestRead(ask: () => Promise<() => void>): () => Promise<void> {
  const latest = useRef(0);
  const read = useCallback(async () => {
    const request = ++latest.current;
    const show = await ask();
    if (request === latest.current) show();
  }, [ask]);
  useEffect(() => {
    void read();
    window.addEventListener("focus", read);
    return () => {
      latest.current += 1;
      window.removeEventListener("focus", read);
    };
  }, [read]);
  return read;
}

function wordsFor({ computer, question, program }: Prompt, taskId: string | undefined): string {
  if (!question && !taskId) return m.accountsLocalNetworkOn({ computer });
  // An older first mate names neither, and tells only of other apps' data.
  const fact = macosQuestionSaid(computer, {
    question: question ?? "app-data",
    program: program ?? "",
  });
  return wordSaid(fact) ?? englishOf(fact);
}

function PromptRow({
  prompt,
  taskId,
  read,
}: {
  prompt: Prompt;
  taskId?: string;
  read: () => Promise<void>;
}) {
  const desktop = thisDesktop();
  const mac = desktop.mac && !desktop.inBrowser;
  const homeShares = useShellStore((s) => screenSharingHost(s.thisMac, mac) !== null);
  const [failed, setFailed] = useState(false);
  const { computer, computerId, token } = prompt;
  const share = computerId ? mac && prompt.screenSharing : homeShares;
  const act = async (action: Promise<boolean>) => {
    setFailed(!(await action.catch(() => false)));
    await read();
  };
  return (
    <div
      role="status"
      data-mac-prompt={computerId ?? "home"}
      style={{ display: "grid", gap: "var(--space-2)", marginBlock: "var(--space-3)" }}
    >
      <span>{wordsFor(prompt, taskId)}</span>
      {(share || (taskId && token)) && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--space-2)" }}>
          {taskId && token && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void act(window.infinitary.devices.stopCommand(taskId, token))}
            >
              {m.accountsStopCommand()}
            </Button>
          )}
          {share && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void act(window.infinitary.devices.screenSharing(computerId))}
            >
              {m.accountsOpenScreenSharing()}
            </Button>
          )}
        </div>
      )}
      {failed && <span>{m.accountsMacPromptFailed({ computer })}</span>}
    </div>
  );
}
