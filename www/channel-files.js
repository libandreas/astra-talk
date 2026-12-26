// Each ready connection can supply a file. PeerJS reassembles binary packets
// before handing them to the receiver; the first verified copy is committed.
const fileRequests = new Map();
const sendingFiles = new WeakMap();

function scheduleFileTimeout(today, path, request) {
	clearTimeout(request.timer);
	request.timer = setTimeout(async () => {
		if (fileRequests.get(path) !== request) return;
		console.warn(`[Files] Timeout: channel=[private], path=${path}, request=${request.id}, peers=${request.asked.size}, incoming=${request.incoming.size}, live=${Boolean(request.live)}`);
		fileRequests.delete(path);
		updateAttachmentTransfer(path, 'Transfer timed out. Waiting to retry…');
		if (!request.live && !request.incoming.size) return;
		try {
			const stored = await getStorageData(getChatSessionJsonStorageKey(today));
			const history = typeof stored === 'string' ? JSON.parse(stored) : stored || [];
			await requestHistoryFiles(today, history, path);
		} catch (error) {
			console.warn(`[Files] Retry failed: ${error.message}`);
		}
	}, 60000);
}

async function requestHistoryFiles(today, messages, onlyPath, livePeer) {
	const peers = [...links.values()].filter(link => link.today === today && link.ready && link.connection.open);
	if (!peers.length || getStorageRoute() !== 'opfs') {
		console.warn(`[Files] Request skipped: channel=[private], peers=${peers.length}, storage=${getStorageRoute()}`);
		return;
	}
	for (const [path, file] of historyFiles(today, messages)) {
		if (onlyPath && path !== onlyPath) continue;
		try {
			if (await hasStoredFile(path)) continue;
		} catch (error) {
			console.error(`[Files] Lookup failed: channel=[private], path=${path}, error=${error.stack || error.message}`);
			trigger_error(error);
			continue;
		}
		let request = fileRequests.get(path);
		if (request?.live) continue;
		if (!request) {
			request = { id: crypto.randomUUID(), size: file.size, asked: new Set(), incoming: new Map(), livePeer };
			fileRequests.set(path, request);
			scheduleFileTimeout(today, path, request);
		}
		for (const link of peers) {
			if (request.asked.has(link.connection) || !link.connection.open) continue;
			try {
				link.connection.send({ type: 'request-channel-file', today, path, requestId: request.id });
				request.asked.add(link.connection);
				if (!request.incoming.size) {
					const names = peers.filter(peer => request.asked.has(peer.connection))
						.map(peer => peer.profile?.displayName || peer.displayName || peer.connection.peer);
					updateAttachmentTransfer(path, `Waiting for ${names.join(', ')}…`);
				}
				console.warn(`[Files] Requested: channel=[private], peer=${link.connection.peer}, path=${path}, request=${request.id}, expectedBytes=${file.size ?? 'unknown'}`);
			} catch (error) {
				console.warn(`[Files] Request failed: ${error.message}`);
			}
		}
	}
}

async function sendChannelFile(link, path, requestId) {
		const today = link.today;
		let sending = sendingFiles.get(link);
		if (!sending) sendingFiles.set(link, sending = new Set());
		if (sending.has(requestId)) return;
		sending.add(requestId);
		try {
			const blob = await getStorageData(path, { as: 'blob' });
			if (!(blob instanceof Blob)) {
				console.warn(`[Files] Source missing: channel=[private], peer=${link.connection.peer}, path=${path}, request=${requestId}`);
				return;
			}
			console.warn(`[Files] Sending: channel=[private], peer=${link.connection.peer}, path=${path}, request=${requestId}, bytes=${blob.size}`);
			const chunkSize = 64 * 1024;
			for (let offset = 0; offset < blob.size || offset === 0; offset += chunkSize) {
				while (link.connection.open && sending.has(requestId) &&
					(link.connection.bufferSize || link.connection.dataChannel?.bufferedAmount > 256 * 1024)) {
					await new Promise(resolve => setTimeout(resolve, 20));
				}
				if (!link.connection.open || !sending.has(requestId)) break;
				const bytes = await blob.slice(offset, offset + chunkSize).arrayBuffer();
				if (!link.connection.open || !sending.has(requestId)) break;
				link.connection.send({ type: 'channel-file', today, path, requestId, offset, size: blob.size, bytes });
				if (offset + bytes.byteLength === blob.size) console.warn(`[Files] Queued all bytes: peer=${link.connection.peer}, path=${path}, request=${requestId}, bytes=${blob.size}`);
			}
		} finally {
			sending.delete(requestId);
		}
}

async function handleChannelFile(link, packet) {
	const { today, path, requestId } = packet;
	const key = getChatSessionJsonStorageKey(today);
	if (typeof path !== 'string' || typeof requestId !== 'string') return;
	if (packet.type === 'cancel-channel-file') {
		sendingFiles.get(link)?.delete(requestId);
		return;
	}
	if (packet.type === 'request-channel-file') {
		const stored = await getStorageData(key);
		const history = typeof stored === 'string' ? JSON.parse(stored) : stored || [];
		if (historyFiles(today, history).has(path)) await sendChannelFile(link, path, requestId);
		else console.warn(`[Files] Request has no history reference: channel=[private], peer=${link.connection.peer}, path=${path}, request=${requestId}`);
		return;
	}

	const request = fileRequests.get(path);
	const bytes = packet.bytes;
	const binary = bytes instanceof ArrayBuffer || ArrayBuffer.isView(bytes) || bytes instanceof Blob;
	if (request?.id !== requestId || !request.asked.has(link.connection) || !binary) {
		console.warn(`[Files] Unexpected packet: peer=${link.connection.peer}, path=${path}, request=${requestId}, activeRequest=${request?.id || 'none'}, binary=${binary}, bytesType=${Object.prototype.toString.call(bytes)}`);
		return;
	}
	const byteLength = bytes instanceof Blob ? bytes.size : bytes.byteLength;
	if (!Number.isSafeInteger(packet.size) || packet.size < 0 || !Number.isSafeInteger(packet.offset) ||
		(request.size != null && packet.size !== request.size) ||
		byteLength > 65536 || packet.offset + byteLength > packet.size) {
		console.warn(`[Files] Invalid chunk: peer=${link.connection.peer}, path=${path}, offset=${packet.offset}, bytes=${byteLength}, total=${packet.size}, expected=${request.size ?? 'unknown'}`);
		return;
	}
	let transfer = request.incoming.get(link);
	if (!transfer) {
		if (packet.offset !== 0) return;
		transfer = { parts: [], length: 0, size: packet.size };
		request.incoming.set(link, transfer);
		console.warn(`[Files] Receiving: peer=${link.connection.peer}, path=${path}, request=${requestId}, bytes=${packet.size}, bytesType=${Object.prototype.toString.call(bytes)}`);
	}
	if (packet.offset !== transfer.length || packet.size !== transfer.size || (!byteLength && packet.size)) {
		console.warn(`[Files] Chunk sequence mismatch: peer=${link.connection.peer}, path=${path}, offset=${packet.offset}, expectedOffset=${transfer.length}, total=${packet.size}, expectedTotal=${transfer.size}`);
		return;
	}
	transfer.parts.push(bytes);
	transfer.length += byteLength;
	// Show the most advanced copy when multiple peers answer the same request.
	let source = link;
	let progress = transfer;
	for (const [peer, incoming] of request.incoming) {
		if (incoming.length > progress.length) {
			source = peer;
			progress = incoming;
		}
	}
	const name = source.profile?.displayName || source.displayName || source.connection.peer;
	const percent = progress.size ? Math.floor(progress.length * 100 / progress.size) : 100;
	const action = request.live || request.livePeer === source ? 'Receiving live from' : 'Downloading from';
	updateAttachmentTransfer(path, `${percent}% · ${action} ${name}`);
	scheduleFileTimeout(today, path, request);
	if (transfer.length !== packet.size) return;
	const committed = await navigator.locks.request(key, async () => {
		if (fileRequests.get(path) !== request) return;
		const stored = await getStorageData(key);
		const history = typeof stored === 'string' ? JSON.parse(stored) : stored || [];
		const file = historyFiles(today, history).get(path);
		if (!file || (file.size != null && file.size !== transfer.size)) {
			console.warn(`[Files] Commit rejected: path=${path}, historyReference=${Boolean(file)}, bytes=${transfer.size}, expected=${file?.size ?? 'unknown'}`);
			return;
		}
		const blob = new Blob(transfer.parts, { type: file.mimeType || 'application/octet-stream' });
		if (file.sha256 && await fileDigest(blob) !== file.sha256) {
			updateAttachmentTransfer(path, 'Verification failed. Waiting to retry…');
			console.warn(`[Files] Checksum mismatch: peer=${link.connection.peer}, path=${path}, request=${requestId}`);
			return;
		}
		if (!await hasStoredFile(path)) await setStorageData(path, blob);
		clearTimeout(request.timer);
		fileRequests.delete(path);
		return true;
	});
	if (committed) {
		document.dispatchEvent(new CustomEvent('channel-file-saved', { detail: { today, path } }));
		console.warn(`[Files] Saved: channel=[private], peer=${link.connection.peer}, path=${path}, bytes=${transfer.size}`);
		for (const connection of request.asked) {
			if (connection !== link.connection && connection.open) connection.send({ type: 'cancel-channel-file', today, path, requestId });
		}
		if (today === activeChatSessionId) await reloadChatFromStorage();
	}
}
