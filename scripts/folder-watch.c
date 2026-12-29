/*
 * Watches folders for the app on a Mac (src/core/folderWatch.ts).
 *
 * macOS has a program that watches folders register them again when its file
 * change service (fseventsd) is replaced. For a watch on a run loop, which is
 * how Node watches, it does so on that program's main thread, whichever
 * thread opened the watch, and waits there until the new service answers:
 * 58 seconds on a busy Mac. So the app watches through this program, and only
 * this program waits.
 *
 * It reads requests from its input and writes what it heard to its output,
 * each ended by a zero byte, the one byte no path can hold:
 *
 *   in   w<id> <r|f> <folder>   watch the folder with (r) or without (f) what its folders hold
 *   in   u<id>                  end that watch
 *   out  s<id>                  the watch is in place
 *   out  c<id> <name>           this name inside the folder changed
 *   out  l<id>                  changes were let go, so any name may have changed
 *   out  f<id>                  the folder could not be watched
 *
 * It ends when its input does, so it never outlives the app.
 */
#include <CoreServices/CoreServices.h>
#include <dispatch/dispatch.h>
#include <errno.h>
#include <pthread.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

typedef struct Watch {
  unsigned long id;
  bool recursive;
  bool lost;
  char *root;
  size_t root_length;
  FSEventStreamRef stream;
  struct Watch *next;
} Watch;

/* Every watch is opened, heard and ended on this one queue, so only it reads this list. */
static dispatch_queue_t queue;
static Watch *watches;

/*
 * What the app has not read yet. fseventsd keeps in its own memory whatever a
 * program is slow to take, so every change is taken at once and kept here, up
 * to this many bytes; past them the changes are let go and the app told so.
 */
enum { HELD_BYTES = 4 * 1024 * 1024 };
static char held[2][HELD_BYTES];
static int filling;
static size_t filled;
static bool let_go;
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t added = PTHREAD_COND_INITIALIZER;

static bool say(char kind, unsigned long id, const char *name) {
  char head[32];
  size_t head_length = (size_t)snprintf(head, sizeof head, name ? "%c%lu " : "%c%lu", kind, id);
  size_t name_length = name ? strlen(name) : 0;
  size_t length = head_length + name_length + 1;
  pthread_mutex_lock(&lock);
  bool fits = filled + length <= HELD_BYTES;
  if (fits) {
    char *at = held[filling] + filled;
    memcpy(at, head, head_length);
    if (name) memcpy(at + head_length, name, name_length);
    at[length - 1] = 0;
    filled += length;
    pthread_cond_signal(&added);
  } else {
    let_go = true;
  }
  pthread_mutex_unlock(&lock);
  return fits;
}

static void say_lost(void *unused) {
  (void)unused;
  for (Watch *watch = watches; watch; watch = watch->next)
    if (watch->lost) watch->lost = !say('l', watch->id, NULL);
}

static void *write_held(void *unused) {
  (void)unused;
  for (;;) {
    pthread_mutex_lock(&lock);
    while (filled == 0) pthread_cond_wait(&added, &lock);
    const char *at = held[filling];
    size_t left = filled;
    bool lost = let_go;
    filling = !filling;
    filled = 0;
    let_go = false;
    pthread_mutex_unlock(&lock);
    if (lost) dispatch_async_f(queue, NULL, say_lost);
    while (left > 0) {
      ssize_t wrote = write(STDOUT_FILENO, at, left);
      if (wrote < 0 && errno == EINTR) continue;
      if (wrote <= 0) _exit(0);
      at += wrote;
      left -= (size_t)wrote;
    }
  }
}

/*
 * What fs.watch leaves out too (libuv's src/unix/fsevents.c). A dropped
 * change has no name here, only its flag: each reader of a watch keeps a
 * slower look of its own for those (docs/fseventsd.md).
 */
static const FSEventStreamEventFlags NOT_A_CHANGE =
    kFSEventStreamEventFlagUserDropped | kFSEventStreamEventFlagKernelDropped |
    kFSEventStreamEventFlagEventIdsWrapped | kFSEventStreamEventFlagHistoryDone |
    kFSEventStreamEventFlagMount | kFSEventStreamEventFlagUnmount |
    kFSEventStreamEventFlagRootChanged;

static void heard(ConstFSEventStreamRef stream, void *info, size_t count, void *paths,
                  const FSEventStreamEventFlags flags[], const FSEventStreamEventId ids[]) {
  (void)stream;
  (void)ids;
  Watch *watch = info;
  for (size_t i = 0; i < count; i++) {
    if (flags[i] & NOT_A_CHANGE) continue;
    const char *name = ((char **)paths)[i];
    if (strncmp(name, watch->root, watch->root_length) != 0) continue;
    name += watch->root_length;
    /* "/" alone keeps its slash; every other folder's names follow one. */
    if (watch->root_length > 1) {
      if (*name != '/') continue;
      name++;
    }
    if (*name == 0 || (!watch->recursive && strchr(name, '/'))) continue;
    if (!say('c', watch->id, name)) watch->lost = true;
  }
}

static void end_watch(unsigned long id) {
  for (Watch **at = &watches; *at; at = &(*at)->next) {
    Watch *watch = *at;
    if (watch->id != id) continue;
    *at = watch->next;
    FSEventStreamStop(watch->stream);
    FSEventStreamInvalidate(watch->stream);
    FSEventStreamRelease(watch->stream);
    free(watch->root);
    free(watch);
    return;
  }
}

static void begin_watch(unsigned long id, bool recursive, const char *folder) {
  Watch *watch = calloc(1, sizeof *watch);
  /* The service names a change by its real path. */
  if (!watch || !(watch->root = realpath(folder, NULL))) {
    free(watch);
    say('f', id, NULL);
    return;
  }
  watch->id = id;
  watch->recursive = recursive;
  watch->root_length = strlen(watch->root);
  CFStringRef path = CFStringCreateWithFileSystemRepresentation(NULL, watch->root);
  CFArrayRef paths = path ? CFArrayCreate(NULL, (const void **)&path, 1, &kCFTypeArrayCallBacks) : NULL;
  FSEventStreamContext context = {.info = watch};
  if (paths)
    watch->stream = FSEventStreamCreate(
        NULL, heard, &context, paths, kFSEventStreamEventIdSinceNow, 0.05,
        kFSEventStreamCreateFlagNoDefer | kFSEventStreamCreateFlagFileEvents);
  if (paths) CFRelease(paths);
  if (path) CFRelease(path);
  if (watch->stream) {
    FSEventStreamSetDispatchQueue(watch->stream, queue);
    if (FSEventStreamStart(watch->stream)) {
      watch->next = watches;
      watches = watch;
      say('s', id, NULL);
      return;
    }
    FSEventStreamInvalidate(watch->stream);
    FSEventStreamRelease(watch->stream);
  }
  free(watch->root);
  free(watch);
  say('f', id, NULL);
}

static void asked(void *context) {
  char *request = context, *rest;
  unsigned long id = strtoul(request + 1, &rest, 10);
  if (request[0] == 'u') end_watch(id);
  if (request[0] == 'w' && rest[0] == ' ' && rest[1] && rest[2] == ' ')
    begin_watch(id, rest[1] == 'r', rest + 3);
  free(request);
}

int main(void) {
  queue = dispatch_queue_create("folders", DISPATCH_QUEUE_SERIAL);
  pthread_t writer;
  if (pthread_create(&writer, NULL, write_held, NULL) != 0) return 1;
  char *request = NULL;
  size_t room = 0;
  while (getdelim(&request, &room, 0, stdin) > 0) {
    dispatch_async_f(queue, request, asked);
    request = NULL;
    room = 0;
  }
  /* Not a return: a queue waiting on a service that does not answer would hold the exit. */
  _exit(0);
}
