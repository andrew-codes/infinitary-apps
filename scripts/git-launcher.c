/*
 * Infinitary's git on a crewmate's search path (git integration phase 2,
 * docs/forge.md "The app's own git").
 *
 * The app puts the directory holding this program, built as `git`, first on
 * the search path of every child it starts (src/core/hostEnv.ts), so `git`
 * in a crewmate's shell, and in whatever Claude's client runs, is the app's
 * own git, and every other program the computer has stays visible behind it.
 * INFINITARY_GIT_DIR (or the older FM3000_GIT_DIR) names the app's git
 * tree. That git is built to be told where its parts are: these are the
 * three variables dugite's setupEnvironment gives the app's own git calls on
 * macOS (src/core/workspace/bundledGit.ts; git.test.ts holds the two
 * together).
 *
 * It is a compiled program, not a #! script: macOS 26 keeps a 1 KB kernel
 * buffer for each script started from inside a script-started process, and
 * none for a compiled one (INF-2173). scripts/build-git-launcher.ts builds
 * it, for both Mac chips in one file, when `pnpm install` runs on a Mac.
 */
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif

static const char *named(const char *name, const char *older) {
  const char *value = getenv(name);
  if (value && *value) return value;
  value = getenv(older);
  return value ? value : "";
}

static int missing(void) {
  fputs("git: not found\n", stderr);
  return 127;
}

/* Sets `name` to `dir` followed by `tail`; 0 when it would not fit. */
static int setUnder(const char *name, const char *dir, const char *tail) {
  char value[PATH_MAX];
  int length = snprintf(value, sizeof value, "%s%s", dir, tail);
  if (length < 0 || (size_t)length >= sizeof value) return 0;
  return setenv(name, value, 1) == 0;
}

static int ownDir(char *out) {
#ifdef __APPLE__
  char self[PATH_MAX];
  uint32_t size = sizeof self;
  if (_NSGetExecutablePath(self, &size) != 0 || !realpath(self, out)) return 0;
#else
  if (!realpath("/proc/self/exe", out)) return 0;
#endif
  char *slash = strrchr(out, '/');
  if (!slash) return 0;
  *slash = '\0';
  return 1;
}

#ifdef __x86_64__
#define OWN_TREE "/git/darwin-x64"
#else
#define OWN_TREE "/git/darwin-arm64"
#endif

/*
 * Runs the git tree at `dir`. Returns 0 when it holds no git, else the exit
 * status of a git that could not be started.
 */
static int runTree(const char *dir, char **argv) {
  char binary[PATH_MAX];
  int length = snprintf(binary, sizeof binary, "%s/bin/git", dir);
  if (length < 0 || (size_t)length >= sizeof binary || access(binary, X_OK) != 0) return 0;
  if (!setUnder("GIT_EXEC_PATH", dir, "/libexec/git-core") ||
      !setUnder("GIT_TEMPLATE_DIR", dir, "/share/git-core/templates") ||
      !setUnder("GIT_CONFIG_SYSTEM", dir, "/etc/gitconfig")) {
    return missing();
  }
  argv[0] = binary;
  execv(binary, argv);
  perror("git");
  return 126;
}

/*
 * Runs the git tree the build put beside this program's folder, as
 * bundledGitLocation (src/core/workspace/bundledGit.ts) lays both out in a
 * packaged app and in a checkout. Returns as runTree does.
 */
static int runOwnTree(char **argv) {
  char here[PATH_MAX];
  if (!ownDir(here)) return 0;
  char *slash = strrchr(here, '/');
  if (!slash) return 0;
  *slash = '\0';
  char tree[PATH_MAX];
  int length = snprintf(tree, sizeof tree, "%s%s", here, OWN_TREE);
  if (length < 0 || (size_t)length >= sizeof tree) return 0;
  return runTree(tree, argv);
}

int main(int argc, char **argv) {
  (void)argc;
  int status;
  const char *dir = named("INFINITARY_GIT_DIR", "FM3000_GIT_DIR");
  if (*dir && (status = runTree(dir, argv)) != 0) return status;

  /*
   * No search path at all: a program found this launcher on its own path and
   * started it with a cleared environment, as Go and Ruby programs do. There
   * is no next git to step aside for, and a refusal can pass for an empty
   * answer: a secrets scan read nothing and ended as if clean.
   */
  const char *path = getenv("PATH");
  if (!path) return (status = runOwnTree(argv)) != 0 ? status : missing();

  /* No app git named: step aside for the next git on the search path. */
  if (*named("INFINITARY_GIT_STEPPED_ASIDE", "FM3000_GIT_STEPPED_ASIDE")) return missing();
  setenv("INFINITARY_GIT_STEPPED_ASIDE", "1", 1);
  char here[PATH_MAX];
  if (!ownDir(here)) return missing();
  size_t size = strlen(path) + 1;
  char *copy = strdup(path);
  char *rest = malloc(size);
  if (!copy || !rest) return missing();
  size_t used = 0;
  int kept = 0;
  char *cursor = copy;
  for (char *entry = strsep(&cursor, ":"); entry; entry = strsep(&cursor, ":")) {
    char resolved[PATH_MAX];
    if (*entry && realpath(entry, resolved) && strcmp(resolved, here) == 0) continue;
    if (kept++) rest[used++] = ':';
    size_t length = strlen(entry);
    memcpy(rest + used, entry, length);
    used += length;
  }
  rest[used] = '\0';
  free(copy);
  if (!*rest) return missing();
  setenv("PATH", rest, 1);
  free(rest);
  argv[0] = "git";
  execvp("git", argv);
  return missing();
}
