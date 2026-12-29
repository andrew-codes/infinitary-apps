import koffi from "koffi";
import { hostPlatform } from "../platform";

/** Apple chips' own graphics driver; an Intel Mac has no such entry, so it answers nothing. */
const CHIP = "AGXAccelerator";
/** One per connection a program opens to the chip, under the chip's entry. */
const CONNECTION = "AGXDeviceUserClient";
const SERVICE_PLANE = "IOService";
/** `kCFStringEncodingUTF8` and `kCFNumberSInt64Type` (CoreFoundation). */
const UTF8 = 0x08000100;
const SINT64 = 4;
const CREATOR_BYTES = 256;
/** A list that changed while it was walked is walked again, at most this many times. */
const WALKS = 3;

type Ref = unknown;
type Entry = number;

/** The CoreFoundation types the driver's values have, each by the number the system gives it. */
type Kind = "dictionary" | "array" | "number" | "text";

/** The system's own calls, bound once (`bind`). */
export type GraphicsCalls = {
  matching: (name: string) => Ref;
  service: (port: number, matching: Ref) => Entry;
  children: (entry: Entry, plane: string, iterator: [Entry]) => number;
  next: (iterator: Entry) => Entry;
  valid: (iterator: Entry) => boolean;
  reset: (iterator: Entry) => void;
  release: (object: Entry) => number;
  conforms: (object: Entry, name: string) => boolean;
  property: (entry: Entry, key: Ref, allocator: null, options: number) => Ref;
  free: (ref: Ref) => void;
  typeOf: (ref: Ref) => number;
  kinds: Record<Kind, number>;
  inDictionary: (dictionary: Ref, key: Ref) => Ref;
  count: (array: Ref) => number;
  inArray: (array: Ref, index: number) => Ref;
  number: (number: Ref, type: number, out: [number | bigint]) => boolean;
  text: (string: Ref, out: Buffer, size: number, encoding: number) => boolean;
  keys: Record<"statistics" | "busy" | "usage" | "time" | "creator", Ref>;
};

let bound: GraphicsCalls | null | undefined;

function bind(): GraphicsCalls {
  const io = koffi.load("/System/Library/Frameworks/IOKit.framework/IOKit");
  const cf = koffi.load("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation");
  const string = cf.func(
    // i18n-exempt: a C declaration koffi binds, read by no one
    "void *CFStringCreateWithCString(void *allocator, const char *text, uint32_t encoding)",
  );
  const key = (text: string): Ref => string(null, text, UTF8);
  return {
    // i18n-exempt: a C declaration koffi binds, read by no one
    matching: io.func("void *IOServiceMatching(const char *name)"),
    // i18n-exempt: a C declaration koffi binds, read by no one
    service: io.func("uint32_t IOServiceGetMatchingService(uint32_t port, void *matching)"),
    children: io.func(
      // i18n-exempt: a C declaration koffi binds, read by no one
      "int IORegistryEntryGetChildIterator(uint32_t entry, const char *plane, _Out_ uint32_t *iterator)",
    ),
    // i18n-exempt: a C declaration koffi binds, read by no one
    next: io.func("uint32_t IOIteratorNext(uint32_t iterator)"),
    // i18n-exempt: a C declaration koffi binds, read by no one
    valid: io.func("bool IOIteratorIsValid(uint32_t iterator)"),
    // i18n-exempt: a C declaration koffi binds, read by no one
    reset: io.func("void IOIteratorReset(uint32_t iterator)"),
    // i18n-exempt: a C declaration koffi binds, read by no one
    release: io.func("int IOObjectRelease(uint32_t object)"),
    // i18n-exempt: a C declaration koffi binds, read by no one
    conforms: io.func("bool IOObjectConformsTo(uint32_t object, const char *name)"),
    property: io.func(
      // i18n-exempt: a C declaration koffi binds, read by no one
      "void *IORegistryEntryCreateCFProperty(uint32_t entry, void *key, void *allocator, uint32_t options)",
    ),
    // i18n-exempt: a C declaration koffi binds, read by no one
    free: cf.func("void CFRelease(void *ref)"),
    // i18n-exempt: a C declaration koffi binds, read by no one
    typeOf: cf.func("unsigned long CFGetTypeID(void *ref)"),
    kinds: {
      // i18n-exempt: a C declaration koffi binds, read by no one
      dictionary: cf.func("unsigned long CFDictionaryGetTypeID()")(),
      // i18n-exempt: a C declaration koffi binds, read by no one
      array: cf.func("unsigned long CFArrayGetTypeID()")(),
      // i18n-exempt: a C declaration koffi binds, read by no one
      number: cf.func("unsigned long CFNumberGetTypeID()")(),
      // i18n-exempt: a C declaration koffi binds, read by no one
      text: cf.func("unsigned long CFStringGetTypeID()")(),
    },
    // i18n-exempt: a C declaration koffi binds, read by no one
    inDictionary: cf.func("void *CFDictionaryGetValue(void *dictionary, void *key)"),
    // i18n-exempt: a C declaration koffi binds, read by no one
    count: cf.func("long CFArrayGetCount(void *array)"),
    // i18n-exempt: a C declaration koffi binds, read by no one
    inArray: cf.func("void *CFArrayGetValueAtIndex(void *array, long index)"),
    // i18n-exempt: a C declaration koffi binds, read by no one
    number: cf.func("bool CFNumberGetValue(void *number, long type, _Out_ int64_t *out)"),
    text: cf.func(
      // i18n-exempt: a C declaration koffi binds, read by no one
      "bool CFStringGetCString(void *string, _Out_ uint8_t *out, long size, uint32_t encoding)",
    ),
    keys: {
      statistics: key("PerformanceStatistics"),
      // i18n-exempt: the driver's own name for the figure, read by no one
      busy: key("Device Utilization %"),
      usage: key("AppUsage"),
      time: key("accumulatedGPUTime"),
      creator: key("IOUserClientCreator"),
    },
  };
}

function calls(): GraphicsCalls | null {
  if (bound !== undefined) return bound;
  try {
    bound = hostPlatform() === "darwin" ? bind() : null;
  } catch {
    bound = null;
  }
  return bound;
}

/** Runs `read` on the chip's entry and lets the entry go; undefined where there is none. */
function onChip<T>(
  native: GraphicsCalls | null,
  read: (native: GraphicsCalls, chip: Entry) => T | undefined,
): T | undefined {
  if (!native) return undefined;
  const chip = native.service(0, native.matching(CHIP));
  if (!chip) return undefined;
  try {
    return read(native, chip);
  } finally {
    native.release(chip);
  }
}

/**
 * The value when it is of the type its reader takes, else undefined. Apple
 * documents none of these values, and a CoreFoundation call handed another
 * type ends the process rather than throwing, so every value passes here first.
 */
function typed(native: GraphicsCalls, value: Ref, kind: Kind): Ref | undefined {
  return value && native.typeOf(value) === native.kinds[kind] ? value : undefined;
}

/** Reads one property of an entry and frees it; undefined when it is missing or of another type. */
function withProperty<T>(
  native: GraphicsCalls,
  entry: Entry,
  key: Ref,
  kind: Kind,
  read: (value: Ref) => T | undefined,
): T | undefined {
  const value = native.property(entry, key, null, 0);
  if (!value) return undefined;
  try {
    return typed(native, value, kind) === undefined ? undefined : read(value);
  } finally {
    native.free(value);
  }
}

/** A number in a value already known to be a dictionary. */
function numberIn(native: GraphicsCalls, dictionary: Ref, key: Ref): number | undefined {
  const value = typed(native, native.inDictionary(dictionary, key), "number");
  const out: [number | bigint] = [0];
  return value !== undefined && native.number(value, SINT64, out) ? Number(out[0]) : undefined;
}

/**
 * The share of the graphics chip in use, 0 to 1, by the driver's own "Device
 * Utilization %". Undefined on a computer whose chip does not answer, which is
 * never the same as 0.
 */
export function readGraphicsBusy(native = calls()): number | undefined {
  const percent = onChip(native, (native, chip) =>
    withProperty(native, chip, native.keys.statistics, "dictionary", (statistics) =>
      numberIn(native, statistics, native.keys.busy),
    ),
  );
  return percent !== undefined && percent >= 0 && percent <= 100 ? percent / 100 : undefined;
}

/**
 * The time the chip has spent on each program's open connections, in
 * milliseconds by process number. Undefined where the chip does not answer,
 * where a connection does not tell its program or its time, or while
 * connections come and go too fast to list them all: a program left out would
 * read as having used none.
 */
export function readGraphicsTimes(native = calls()): Map<number, number> | undefined {
  return onChip(native, (native, chip) => {
    const found: [Entry] = [0];
    if (native.children(chip, SERVICE_PLANE, found) !== 0) return undefined;
    const [iterator] = found;
    try {
      for (let walk = 0; walk < WALKS; walk++) {
        const times = programTimes(native, iterator);
        if (native.valid(iterator)) return times;
        native.reset(iterator);
      }
      return undefined;
    } finally {
      native.release(iterator);
    }
  });
}

function programTimes(native: GraphicsCalls, iterator: Entry): Map<number, number> | undefined {
  const times = new Map<number, number>();
  for (let entry = native.next(iterator); entry; entry = native.next(iterator)) {
    try {
      if (!native.conforms(entry, CONNECTION)) continue;
      const pid = creatorOf(native, entry);
      const spent = spentOn(native, entry);
      if (pid === undefined || spent === undefined) return undefined;
      times.set(pid, (times.get(pid) ?? 0) + spent);
    } finally {
      native.release(entry);
    }
  }
  return times;
}

/** The program that opened a connection: the driver writes it as "pid 662, name". */
function creatorOf(native: GraphicsCalls, entry: Entry): number | undefined {
  return withProperty(native, entry, native.keys.creator, "text", (creator) => {
    const text = Buffer.alloc(CREATOR_BYTES);
    if (!native.text(creator, text, text.length, UTF8)) return undefined;
    const pid = /^pid (\d+)/.exec(text.toString("utf8"))?.[1];
    return pid === undefined ? undefined : Number(pid);
  });
}

/**
 * A connection's time over every interface it used, such as Metal; the driver
 * counts nanoseconds. One that has drawn nothing yet has an empty list, which is 0.
 */
function spentOn(native: GraphicsCalls, entry: Entry): number | undefined {
  return withProperty(native, entry, native.keys.usage, "array", (usage) => {
    let sum = 0;
    for (let index = 0; index < native.count(usage); index++) {
      const used = typed(native, native.inArray(usage, index), "dictionary");
      const time = used === undefined ? undefined : numberIn(native, used, native.keys.time);
      if (time === undefined) return undefined;
      sum += time;
    }
    return sum / 1e6;
  });
}
