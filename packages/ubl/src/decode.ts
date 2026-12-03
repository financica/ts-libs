const UTF8_BOM = 0xfeff;

/** Decode raw XML bytes, stripping an optional UTF-8 BOM. */
export const decodeXmlBytes = (bytes: Uint8Array): string => {
	const text = new TextDecoder("utf-8").decode(bytes);
	return text.charCodeAt(0) === UTF8_BOM ? text.slice(1) : text;
};
