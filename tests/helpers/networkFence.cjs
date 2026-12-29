"use strict";

/**
 * The network fence of a test run: Node's `net`, `tls` and `dns` answer
 * only this computer. A connection to loopback or a local socket path goes
 * through; any other address fails as a closed port does (`ECONNREFUSED`),
 * and any other name, which no lookup answers, as one that does not exist
 * (`ENOTFOUND`), so the code
 * under test takes its own failure path. Only the message says why.
 *
 * It is plain CommonJS because `NODE_OPTIONS=--require` loads it before an
 * app or a child process runs a line of its own, and Electron's Node reads
 * no TypeScript. tests/helpers/closedRun.ts hands it to every process a run
 * starts, and its live lanes (`LIVE_LANES` there) never load it.
 */

const INSTALLED = Symbol.for("infinitary.networkFence");

const REFUSED = "closed by the test run's network fence (tests/helpers/networkFence.cjs)";

function isLoopback(host) {
  if (host === undefined || host === null || host === "") return true;
  const name = String(host)
    .replace(/^\[|\]$/g, "")
    .toLowerCase();
  return (
    name === "localhost" ||
    name.endsWith(".localhost") ||
    name === "::1" ||
    name === "0.0.0.0" ||
    name === "::" ||
    /^127\.\d+\.\d+\.\d+$/.test(name) ||
    /^::ffff:127\.\d+\.\d+\.\d+$/.test(name)
  );
}

/** Where a `Socket.connect` call goes: a path, or a host and port. */
function destination(args) {
  // net.connect hands Socket.connect its already-normalized `[options, callback]`.
  const [first, second] = Array.isArray(args[0]) ? args[0] : args;
  if (first !== null && typeof first === "object") {
    return first.path ? { path: first.path } : { host: first.host, port: first.port };
  }
  if (typeof first === "string" && !/^\d+$/.test(first)) return { path: first };
  return { host: typeof second === "string" ? second : undefined, port: first };
}

function refusedConnect(host, port) {
  return Object.assign(new Error(`connect ECONNREFUSED ${host}:${port} - ${REFUSED}`), {
    code: "ECONNREFUSED",
    errno: -61,
    syscall: "connect",
    address: host,
    port: Number(port),
  });
}

function notFound(host) {
  return Object.assign(new Error(`getaddrinfo ENOTFOUND ${host} - ${REFUSED}`), {
    code: "ENOTFOUND",
    errno: -3008,
    syscall: "getaddrinfo",
    hostname: host,
  });
}

function install() {
  const net = require("node:net");
  const dns = require("node:dns");

  const connect = net.Socket.prototype.connect;
  net.Socket.prototype.connect = function fencedConnect(...args) {
    const to = destination(args);
    if (to.path) return connect.apply(this, args);
    if (net.isIP(String(to.host)) === 0 && to.host !== undefined && to.host !== null) {
      // A name goes through the lookup that resolves it, which the fence below
      // answers for every name but a local one; a lookup the caller supplied
      // answers by its own rules, so each address it gives is checked too.
      return connect.apply(this, withCheckedLookup(args));
    }
    if (isLoopback(to.host)) return connect.apply(this, args);
    const error = refusedConnect(to.host, to.port);
    // A socket that fails to connect reports it on its next turn, never inside the call.
    process.nextTick(() => this.destroy(error));
    return this;
  };

  function checkedAddress(address) {
    return typeof address === "string" ? isLoopback(address) : isLoopback(address?.address);
  }

  function withCheckedLookup(args) {
    const wrapped = Array.isArray(args[0]);
    const list = wrapped ? args[0] : args;
    const [first] = list;
    if (first === null || typeof first !== "object") return args;
    const inner = typeof first.lookup === "function" ? first.lookup : dns.lookup;
    const lookup = (name, ...rest) => {
      const done = rest.pop();
      inner(name, ...rest, (error, address, family) => {
        if (error) return done(error);
        const given = Array.isArray(address) ? address : [address];
        if (given.every(checkedAddress)) return done(null, address, family);
        return done(refusedConnect(name, first.port));
      });
    };
    const options = { ...first, lookup };
    const next = [options, ...list.slice(1)];
    if (!wrapped) return next;
    // Node recognizes net.connect's normalized list by a symbol it sets on it.
    for (const symbol of Object.getOwnPropertySymbols(list)) next[symbol] = list[symbol];
    return [next, ...args.slice(1)];
  }

  const fencedName = (name) =>
    name !== undefined && !isLoopback(name) && net.isIP(String(name)) === 0;

  const lookup = dns.lookup;
  dns.lookup = Object.assign(function fencedLookup(name, ...rest) {
    if (!fencedName(name)) return lookup.call(this, name, ...rest);
    const done = rest.find((arg) => typeof arg === "function");
    process.nextTick(() => done?.(notFound(name)));
    return {};
  }, lookup);
  const lookupAsync = dns.promises.lookup;
  dns.promises.lookup = function fencedLookupAsync(name, ...rest) {
    return fencedName(name)
      ? Promise.reject(notFound(name))
      : lookupAsync.call(this, name, ...rest);
  };

  // Every other resolver asks a name server, never this computer's own names.
  for (const method of [
    "resolve",
    "resolve4",
    "resolve6",
    "resolveAny",
    "resolveCaa",
    "resolveCname",
    "resolveMx",
    "resolveNaptr",
    "resolveNs",
    "resolvePtr",
    "resolveSoa",
    "resolveSrv",
    "resolveTxt",
    "reverse",
  ]) {
    dns[method] = function fencedResolve(name, ...rest) {
      const done = rest.find((arg) => typeof arg === "function");
      process.nextTick(() => done?.(notFound(name)));
    };
    dns.promises[method] = (name) => Promise.reject(notFound(name));
  }
}

if (!globalThis[INSTALLED]) {
  globalThis[INSTALLED] = true;
  install();
}

module.exports = { isLoopback };
