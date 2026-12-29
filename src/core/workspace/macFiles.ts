import koffi, { type KoffiFunc } from "koffi";

/**
 * The Mac's own file calls Node has none for, all from its system library.
 * Each names a path and never follows a link at its end. Those the app makes
 * for many files in a row run on koffi's worker thread (`onWorker`): a disk
 * busy reading back pages a short-memory Mac dropped holds one such call for
 * over 100 ms, and on the main thread that is a freeze.
 */

type Call = KoffiFunc<(...args: unknown[]) => number>;

let system: ReturnType<typeof koffi.load> | undefined;
const bound = new Map<string, Call>();

function call(declaration: string): Call {
  let known = bound.get(declaration);
  if (!known) {
    system ??= koffi.load("/usr/lib/libSystem.B.dylib");
    known = system.func(declaration) as Call;
    bound.set(declaration, known);
  }
  return known;
}

/** Runs `fn` on koffi's worker thread with these arguments, which must stay alive until it answers: the caller holds them. */
const onWorker = (fn: Call, ...args: unknown[]): Promise<number> =>
  new Promise<number>((resolve, reject) =>
    fn.async(...args, (error: Error | null, answer: number) =>
      error ? reject(error) : resolve(answer),
    ),
  );

/** clonefile(2)'s flag: a symbolic link is cloned as the link, never followed. */
const CLONE_NOFOLLOW = 0x0001;

/**
 * clonefile(2) of a file or of a whole folder to `to`, which must not exist:
 * the two share their blocks until either changes. It runs on koffi's worker
 * thread, since a large folder takes about half a second.
 */
export async function cloneEntry(from: string, to: string): Promise<void> {
  const clonefile = call(
    // i18n-exempt: a C declaration koffi binds, never shown to a person
    "int clonefile(const char *src, const char *dst, uint32_t flags)",
  );
  const result = await onWorker(clonefile, from, to, CLONE_NOFOLLOW);
  if (result !== 0) throw new Error(`clonefile to ${to} failed`);
}

/** renamex_np(2)'s flag: the two paths trade places in one step. */
const RENAME_SWAP = 0x0002;

/** Trades two entries of one volume in one step: neither path is ever missing. */
export async function swapEntries(one: string, other: string): Promise<void> {
  const renamex = call(
    // i18n-exempt: a C declaration koffi binds, never shown to a person
    "int renamex_np(const char *from, const char *to, uint32_t flags)",
  );
  if ((await onWorker(renamex, one, other, RENAME_SWAP)) !== 0)
    throw new Error(`renamex_np of ${other} failed`);
}

/** copyfile(3)'s flags: ACL, permissions with times, extended attributes; no link followed at either end. */
const COPYFILE_METADATA = 0x1 | 0x2 | 0x4;
const COPYFILE_NOFOLLOW = (1 << 18) | (1 << 19);

/** Gives `to` the permissions, times and attributes of `from`, and none of its bytes. */
export async function copyMetadata(from: string, to: string): Promise<void> {
  const copyfile = call(
    // i18n-exempt: a C declaration koffi binds, never shown to a person
    "int copyfile(const char *from, const char *to, void *state, uint32_t flags)",
  );
  if ((await onWorker(copyfile, from, to, null, COPYFILE_METADATA | COPYFILE_NOFOLLOW)) !== 0)
    throw new Error(`copyfile to ${to} failed`);
}

/** The bytes of `file` no clone shares (APFS's ATTR_CMNEXT_PRIVATESIZE); throws where the disk does not say. */
export async function unsharedBytes(file: string): Promise<number> {
  const getattrlist = call(
    // i18n-exempt: a C declaration koffi binds, never shown to a person
    "int getattrlist(const char *path, void *attrList, void *attrBuf, size_t attrBufSize, uint32_t options)",
  );
  // struct attrlist: bitmapcount, reserved, then the common, volume, directory, file and fork groups.
  const request = Buffer.alloc(24);
  request.writeUInt16LE(5, 0);
  request.writeUInt32LE(0x8000_0000, 4); // ATTR_CMN_RETURNED_ATTRS
  request.writeUInt32LE(0x8, 20); // ATTR_CMNEXT_PRIVATESIZE, under FSOPT_ATTR_CMN_EXTENDED
  const reply = Buffer.alloc(64);
  // FSOPT_ATTR_CMN_EXTENDED | FSOPT_PACK_INVAL_ATTRS | FSOPT_NOFOLLOW
  if ((await onWorker(getattrlist, file, request, reply, reply.length, 0x20 | 0x8 | 0x1)) !== 0)
    throw new Error(`getattrlist of ${file} failed`);
  // The length (4), the returned attribute set (20), then the size.
  return Number(reply.readBigUInt64LE(24));
}

const XATTR_NOFOLLOW = 0x0001;

/** Whether `path` carries the extended attribute `name`. */
export function hasAttribute(path: string, name: string): boolean {
  const getxattr = call(
    // i18n-exempt: a C declaration koffi binds, never shown to a person
    "int64_t getxattr(const char *path, const char *name, void *value, size_t size, uint32_t position, int options)",
  );
  return getxattr(path, name, null, 0, 0, XATTR_NOFOLLOW) >= 0;
}
