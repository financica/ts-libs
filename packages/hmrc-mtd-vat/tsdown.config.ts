import { defineConfig } from "tsdown";

export default defineConfig({
	// The browser collector is its own entry so a client bundle pulls in none
	// of the server code (OAuth, the HTTP clients).
	entry: ["src/index.ts", "src/browser.ts"],
	format: ["esm"],
	dts: true,
	sourcemap: true,
	clean: true,
	treeshake: true,
	target: "es2022",
	outExtensions: () => ({ js: ".js", dts: ".d.ts" }),
});
