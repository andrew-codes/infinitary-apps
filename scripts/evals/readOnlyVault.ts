/**
 * The app's account store as a developer tool may hold it: reading accounts and
 * binding their runtimes, never changing account metadata. `binding` names a
 * Claude account's folder, never a credential.
 */
export function readOnlyVault<V extends object>(vault: V): V {
  return new Proxy(vault, {
    get(target, property) {
      if (!["list", "get", "runtimeFor", "binding"].includes(String(property)))
        throw new Error("Evaluation cannot change account metadata");
      const method = Reflect.get(target, property);
      return typeof method === "function" ? method.bind(target) : method;
    },
  });
}
