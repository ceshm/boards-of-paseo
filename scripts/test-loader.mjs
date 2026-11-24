import { existsSync } from "node:fs";
import { register } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

if (import.meta.url.endsWith("?hook")) {
  // Hook entry point
} else {
  register(`${import.meta.url}?hook`);
}

export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL &&
      !specifier.endsWith(".ts") &&
      !specifier.endsWith(".js")
    ) {
      const parentDir = new URL(".", context.parentURL);
      const tsCandidate = new URL(`${specifier}.ts`, parentDir);
      if (existsSync(fileURLToPath(tsCandidate))) {
        return nextResolve(pathToFileURL(fileURLToPath(tsCandidate)).href, context);
      }
    }
    throw err;
  }
}
