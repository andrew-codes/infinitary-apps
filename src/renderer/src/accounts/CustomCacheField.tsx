import {
  CUSTOM_PROTOCOL_NAMES,
  type CustomApiView,
  type CustomCacheReason,
  type CustomCapabilityProfile,
  customCacheReason,
  customDefaultCacheRetention,
  customUnprofiledRetentions,
} from "@shared/customApi";
import * as m from "@shared/i18n/messages.generated";
import { useId, useRef } from "react";
import { Button } from "../design";

type Retention = "none" | "short" | "long";

function reasonWords(reason: CustomCacheReason, protocol: CustomApiView["protocol"]): string {
  switch (reason.kind) {
    case "needs-caching-profile":
      return m.accountsCustomApiCacheNeedsProfile({ protocol: CUSTOM_PROTOCOL_NAMES[protocol] });
    case "short-marks":
      return m.accountsCustomApiCacheShortMarks();
    case "needs-long-profile":
      return m.accountsCustomApiCacheNeedsLongProfile();
    case "profile-lacks":
      return reason.off.length > 1
        ? m.accountsCustomApiCacheProfileNoCaching()
        : reason.off[0] === "short"
          ? m.accountsCustomApiCacheProfileNoShort()
          : m.accountsCustomApiCacheProfileNoLong();
  }
}

/**
 * A model line's Cache retention field. The options its protocol and picked
 * profile do not allow stay listed but off, and one line under the field
 * names what would turn them on (docs/custom-api.md, "Checked reasoning and
 * cache settings"). A check whose cache marks the server refused is told
 * here too, with one press to None.
 */
export function CustomCacheField({
  name,
  value,
  reasoningProfile,
  profiles,
  protocol,
  locked,
  refused,
  onChange,
}: {
  name: string;
  value: Retention | undefined;
  reasoningProfile: string | undefined;
  profiles: readonly CustomCapabilityProfile[];
  protocol: CustomApiView["protocol"];
  locked: boolean;
  /** The server refused the marks this field sends: what the check says of it. */
  refused?: string;
  onChange: (retention: Retention) => void;
}) {
  const reasonId = useId();
  const field = useRef<HTMLSelectElement>(null);
  const profileRetentions = profiles.find(
    (profile) => profile.id === reasoningProfile,
  )?.cacheRetentions;
  const offered = profileRetentions ?? customUnprofiledRetentions(protocol);
  const reason = customCacheReason(protocol, profileRetentions);
  return (
    <>
      <label className="fm-custom-field">
        <span>{m.accountsCustomApiCache()}</span>
        <select
          ref={field}
          aria-label={m.accountsCustomApiCacheFor({ name })}
          aria-describedby={reason ? reasonId : undefined}
          disabled={locked}
          value={value ?? customDefaultCacheRetention(protocol)}
          onChange={(event) => onChange(event.target.value as Retention)}
        >
          {(["none", "short", "long"] as const).map((retention) => (
            <option key={retention} value={retention} disabled={!offered.includes(retention)}>
              {retention === "none"
                ? m.accountsCustomApiCacheNone()
                : retention === "short"
                  ? m.accountsCustomApiCacheShort()
                  : m.accountsCustomApiCacheLong()}
            </option>
          ))}
        </select>
      </label>
      {reason && (
        <p className="fm-custom-hint" id={reasonId} data-custom-cache-reason>
          {reasonWords(reason, protocol)}
        </p>
      )}
      {refused && (
        <p role="alert" className="fm-custom-field-error" data-custom-cache-refused>
          {refused}
          {!locked && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                onChange("none");
                // The press takes its own button away, so the keyboard goes on from the field it set.
                field.current?.focus();
              }}
            >
              {m.accountsCustomApiCacheUseNone()}
            </Button>
          )}
        </p>
      )}
    </>
  );
}
