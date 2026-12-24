// Marks a CommonJS build directory as CommonJS (the package itself is "type": "module").
import { writeFileSync } from "node:fs";
import { join } from "node:path";
writeFileSync(join(process.argv[2], "package.json"), JSON.stringify({ type: "commonjs" }) + "\n");
