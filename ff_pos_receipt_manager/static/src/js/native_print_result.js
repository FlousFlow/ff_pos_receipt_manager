// Android WebMessage bridge is asynchronous; legacy JavaScript interfaces
// return a JSON string synchronously. Invoke exactly once in either case.
export async function readNativePrintResult(bridge, requestId, payload) {
    const reply = await bridge.printRaw(requestId, JSON.stringify(payload));
    const result = typeof reply === "string" ? JSON.parse(reply) : reply;
    if (!result || typeof result.success !== "boolean" ||
        (result.request_id && result.request_id !== requestId)) {
        throw new Error("Invalid or mismatched native print response");
    }
    return result;
}
