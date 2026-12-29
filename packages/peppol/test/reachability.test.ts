import { beforeEach, describe, expect, it, vi } from "vitest";

const { lookupPeppolParticipant, lookupPeppolDirectory } = vi.hoisted(() => ({
	lookupPeppolParticipant: vi.fn(),
	lookupPeppolDirectory: vi.fn(),
}));

vi.mock("../src/smp-lookup", async (importOriginal) => ({
	...(await importOriginal<object>()),
	lookupPeppolParticipant,
}));
vi.mock("../src/directory-lookup", () => ({ lookupPeppolDirectory }));

const { lookupPeppolReachability } = await import("../src/reachability");

type Status = "registered" | "not_registered" | "error";
const network = (statuses: Record<string, Status>) => {
	lookupPeppolParticipant.mockImplementation(
		async ({ scheme, value }: { scheme: string; value: string }) => {
			const participantId = `${scheme}:${value}`;
			const status = statuses[scheme] ?? "not_registered";
			if (status === "registered") {
				return { status, participantId, documentTypes: ["invoice"] };
			}
			if (status === "error")
				return { status, participantId, message: "timeout" };
			return { status, participantId };
		},
	);
};

describe("lookupPeppolReachability", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		lookupPeppolDirectory.mockResolvedValue({ name: "Acme NV", countryCode: "BE" });
	});

	it("answers with the enterprise number and reports the legacy id offline", async () => {
		network({ "0208": "registered" });
		const reachability = await lookupPeppolReachability({
			identifier: "0123456749",
			country: "BE",
		});
		expect(reachability?.answer).toMatchObject({
			status: "registered",
			participantId: "0208:0123456749",
			legacy: false,
		});
		expect(reachability?.name).toBe("Acme NV");
		expect(
			reachability?.probes.map(({ participantId, status, legacy }) => ({
				participantId,
				status,
				legacy,
			})),
		).toEqual([
			{ participantId: "0208:0123456749", status: "registered", legacy: false },
			{
				participantId: "9925:BE0123456749",
				status: "not_registered",
				legacy: true,
			},
		]);
		// Only the answer is labelled from the directory.
		expect(lookupPeppolDirectory).toHaveBeenCalledTimes(1);
		expect(lookupPeppolDirectory).toHaveBeenCalledWith(
			"iso6523-actorid-upis::0208:0123456749",
			{},
		);
	});

	it("labels only the answer when several ids are registered", async () => {
		network({ "0208": "registered", "9925": "registered" });
		await lookupPeppolReachability({ identifier: "0123456749", country: "BE" });
		expect(lookupPeppolDirectory).toHaveBeenCalledTimes(1);
	});

	it("answers with a legacy id when it is the only registration", async () => {
		network({ "9925": "registered" });
		const reachability = await lookupPeppolReachability({
			identifier: "BE0123456749",
		});
		expect(reachability?.answer).toMatchObject({
			participantId: "9925:BE0123456749",
			legacy: true,
		});
	});

	it("answers with a failure rather than not registered", async () => {
		network({ "9925": "error" });
		const reachability = await lookupPeppolReachability({
			identifier: "0123456749",
			country: "BE",
		});
		expect(reachability?.answer.status).toBe("error");
	});

	it("returns null when the identifier names no participant", async () => {
		expect(await lookupPeppolReachability({ identifier: "0123456749" })).toBeNull();
		expect(lookupPeppolParticipant).not.toHaveBeenCalled();
	});
});
