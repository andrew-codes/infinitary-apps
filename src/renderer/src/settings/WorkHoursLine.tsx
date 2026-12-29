import { dateTimeFormat, formatList, formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import type { WorkHours, WorkHoursWindow } from "@shared/workHours";
import { useEffect, useRef, useState } from "react";
import { Button, Input } from "../design";

const DAYS = [0, 1, 2, 3, 4, 5, 6] as const;
/** The editor's first window: weekdays, nine to five, which the person changes before saving. */
const FIRST_WINDOW: WorkHoursWindow = { days: [1, 2, 3, 4, 5], from: 9 * 60, to: 17 * 60 };

/** A weekday's short name in the app's language; 2023-01-01 fell on a Sunday. */
function dayName(day: number): string {
  return dateTimeFormat({ weekday: "short", timeZone: "UTC" }).format(Date.UTC(2023, 0, 1 + day));
}

/** A minute of the day in the app's own time form, read as wall-clock time. */
function minuteText(minute: number): string {
  return dateTimeFormat({ hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(
    Date.UTC(2023, 0, 1, Math.floor(minute / 60), minute % 60),
  );
}

function windowText(span: WorkHoursWindow): string {
  const days =
    span.days.length === 7
      ? m.settingsDevicesWorkHoursEveryDay()
      : formatList([...span.days].sort((a, b) => a - b).map(dayName));
  return span.from === span.to
    ? m.settingsDevicesWorkHoursAllDay({ days })
    : m.settingsDevicesWorkHoursWindow({
        days,
        from: minuteText(span.from),
        to: minuteText(span.to),
      });
}

/** The hours as the row says them, naming their zone only where it is not the window's own. */
export function workHoursWords(hours: WorkHours): string {
  const windows = formatList(hours.windows.map(windowText));
  const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return hours.zone === own
    ? m.settingsDevicesWorkHoursOnly({ hours: windows })
    : m.settingsDevicesWorkHoursOnlyZone({ hours: windows, zone: hours.zone });
}

const timeValue = (minute: number): string =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

function minuteOf(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const minute = Number(match[1]) * 60 + Number(match[2]);
  return minute < 24 * 60 ? minute : null;
}

/**
 * A computer's own work hours on its Devices row, under Can take work
 * (docs/devices.md, "Work hours"): the hours the app places work on it by
 * itself, or any time, and Change hours, which opens the editor in place.
 */
export function WorkHoursLine({
  computerId,
  device,
  hours,
  onSaved,
}: {
  /** The device id, or null for the first mate's own computer. */
  computerId: string | null;
  /** The computer's own name, never "This computer": each language's sentences take a name in place. */
  device: string;
  hours: WorkHours | undefined;
  onSaved?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  // Closing the editor returns focus to Change hours, which it replaced.
  const [returnFocus, setReturnFocus] = useState(false);
  const change = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (editing || !returnFocus) return;
    change.current?.focus();
    setReturnFocus(false);
  }, [editing, returnFocus]);
  const row = computerId ?? "this";
  if (editing)
    return (
      <WorkHoursEditor
        row={row}
        device={device}
        hours={hours}
        onClose={(saved) => {
          setEditing(false);
          setReturnFocus(true);
          if (saved) onSaved?.();
        }}
      />
    );
  return (
    <div className="fm-devices-row-acts fm-devices-work-hours" data-device-work-hours={row}>
      <span className="fm-devices-summary" data-device-work-hours-line="">
        {hours ? workHoursWords(hours) : m.settingsDevicesWorkHoursAny()}
      </span>
      <Button
        variant="secondary"
        size="sm"
        aria-label={m.settingsDevicesWorkHoursChangeNamed({ device })}
        ref={change}
        data-device-work-hours-change=""
        onClick={() => setEditing(true)}
      >
        {m.settingsDevicesWorkHoursChange()}
      </Button>
    </div>
  );
}

/**
 * The hours editor: windows of weekdays with a start and an end, an end
 * before the start running past midnight and the same start and end the
 * whole day. Save sends them with the zone they were saved in, or this
 * window's own; Any time clears them. Escape and Cancel close it unsaved.
 */
function WorkHoursEditor({
  row,
  device,
  hours,
  onClose,
}: {
  row: string;
  device: string;
  hours: WorkHours | undefined;
  onClose: (saved: boolean) => void;
}) {
  const zone = hours?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [windows, setWindows] = useState<WorkHoursWindow[]>(hours?.windows ?? [FIRST_WINDOW]);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Opening the editor moves focus to its first day, as the rename field takes it.
  const firstDay = useRef<HTMLInputElement>(null);
  useEffect(() => {
    firstDay.current?.focus();
  }, []);
  const change = (index: number, next: Partial<WorkHoursWindow>) => {
    setRefusal(null);
    setWindows((all) => all.map((each, at) => (at === index ? { ...each, ...next } : each)));
  };
  const send = (next: WorkHours | null) => {
    setSaving(true);
    setRefusal(null);
    window.infinitary.devices.setHours(row, next).then(
      () => onClose(true),
      (caught: unknown) => {
        setSaving(false);
        setRefusal(caught instanceof Error ? caught.message : m.settingsSaveFailed());
      },
    );
  };
  const noDays = windows.some((each) => each.days.length === 0);
  return (
    <form
      className="fm-devices-aside fm-devices-work-hours-editor"
      data-device-work-hours-editor={row}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose(false);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (saving) return;
        if (noDays) {
          setRefusal(m.settingsDevicesWorkHoursNoDays());
          return;
        }
        send({ zone, windows });
      }}
    >
      <div className="fm-devices-question">{m.settingsDevicesWorkHoursAsk({ device })}</div>
      <div className="fm-devices-aside-say">{m.settingsDevicesWorkHoursSay()}</div>
      <div className="fm-devices-aside-say inf-mono">
        {m.settingsDevicesWorkHoursZone({ zone })}
      </div>
      {windows.map((span, index) => {
        const id = `work-hours-${row}-${index}`;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: windows have no identity but their place.
          <fieldset key={index} className="fm-devices-aside-actions" data-work-hours-window={index}>
            <legend className="fm-devices-aside-say">
              {m.settingsDevicesWorkHoursDays({ number: formatNumber(index + 1) })}
            </legend>
            {DAYS.map((day) => (
              <label key={day} className="fm-devices-aside-say">
                <input
                  type="checkbox"
                  ref={index === 0 && day === DAYS[0] ? firstDay : undefined}
                  data-work-hours-day={day}
                  checked={span.days.includes(day)}
                  onChange={(event) =>
                    change(index, {
                      days: event.target.checked
                        ? [...span.days, day].sort((a, b) => a - b)
                        : span.days.filter((each) => each !== day),
                    })
                  }
                />
                {dayName(day)}
              </label>
            ))}
            <label className="fm-devices-aside-say" htmlFor={`${id}-from`}>
              {m.settingsDevicesWorkHoursFrom()}
            </label>
            <Input
              id={`${id}-from`}
              type="time"
              data-work-hours-from=""
              value={timeValue(span.from)}
              onChange={(event) => {
                const minute = minuteOf(event.target.value);
                if (minute !== null) change(index, { from: minute });
              }}
              style={{ width: "auto" }}
            />
            <label className="fm-devices-aside-say" htmlFor={`${id}-to`}>
              {m.settingsDevicesWorkHoursTo()}
            </label>
            <Input
              id={`${id}-to`}
              type="time"
              data-work-hours-to=""
              value={timeValue(span.to)}
              onChange={(event) => {
                const minute = minuteOf(event.target.value);
                if (minute !== null) change(index, { to: minute });
              }}
              style={{ width: "auto" }}
            />
            {windows.length > 1 && (
              <Button
                variant="ghost"
                size="sm"
                type="button"
                aria-label={m.settingsDevicesWorkHoursRemoveNamed({
                  number: formatNumber(index + 1),
                })}
                onClick={() => setWindows((all) => all.filter((_, at) => at !== index))}
              >
                {m.settingsDevicesWorkHoursRemove()}
              </Button>
            )}
          </fieldset>
        );
      })}
      <div className="fm-devices-aside-actions">
        {windows.length < 14 && (
          <Button
            variant="secondary"
            size="sm"
            type="button"
            data-work-hours-add=""
            onClick={() => setWindows((all) => [...all, FIRST_WINDOW])}
          >
            {m.settingsDevicesWorkHoursAdd()}
          </Button>
        )}
        <Button type="submit" size="sm" pending={saving} data-work-hours-save="">
          {m.settingsDevicesWorkHoursSave()}
        </Button>
        {hours && (
          <Button
            variant="secondary"
            size="sm"
            type="button"
            data-work-hours-any=""
            onClick={() => send(null)}
          >
            {m.settingsDevicesWorkHoursAnyTime()}
          </Button>
        )}
        <Button variant="ghost" size="sm" type="button" onClick={() => onClose(false)}>
          {m.settingsDevicesCancel()}
        </Button>
      </div>
      {refusal && (
        <div className="fm-devices-aside-say" data-tone="warn" role="alert">
          {refusal}
        </div>
      )}
    </form>
  );
}
