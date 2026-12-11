// saxon-js ships no type declarations; this is the part the PINT A-NZ
// schematron harness uses.
declare module "saxon-js" {
	interface TransformResult {
		principalResult: string;
	}
	const SaxonJS: {
		transform(
			options: {
				stylesheetFileName: string;
				sourceText: string;
				destination: "serialized";
			},
			mode: "sync",
		): TransformResult;
	};
	export default SaxonJS;
}
