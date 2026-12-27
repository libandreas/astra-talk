function sharedChannelPosition(history, peerId) {
	const sharing = history.findLast(entry => !entry.deleted && entry.role === 'location-sharing' && entry.peerId === peerId);
	return sharing?.action === 'disabled' ? undefined : latestChannelPositions(history)[peerId];
}

function latestChannelPositions(history) {
	const positions = Object.create(null);
	for (const entry of history) {
		if (entry.deleted || !['position', 'user'].includes(entry.role) ||
			!Number.isFinite(entry.position?.latitude) || !Number.isFinite(entry.position.longitude)) continue;
		const timestamp = entry.position.timestamp || entry.sentAt;
		if (!Number.isFinite(Date.parse(timestamp))) continue;
		const previous = positions[entry.peerId];
		if (!previous || Date.parse(timestamp) >= Date.parse(previous.timestamp)) {
			positions[entry.peerId] = { ...entry.position, timestamp };
		}
	}
	return positions;
}

function getTodayId(date = new Date()) {
	const pad = number => String(number).padStart(2, '0');
	return date.getFullYear().toString() + pad(date.getMonth() + 1) + pad(date.getDate()) +
		pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds());
}

function markChatDays(messages) {
	const creationIndex = messages.findIndex(message => message.role === 'membership' && message.action === 'created');
	if (creationIndex > 0) {
		messages = [messages[creationIndex], ...messages.slice(0, creationIndex), ...messages.slice(creationIndex + 1)];
	}
	let previousDay = '';
	return messages.map(message => {
		const date = new Date(message.sentAt);
		const day = message.sentAt && Number.isFinite(date.getTime())
			? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
			: '';
		const startsDay = day && day !== previousDay;
		if (day) previousDay = day;
		if (startsDay) return { ...message, dayStart: day };
		if (!Object.hasOwn(message, 'dayStart')) return message;
		const { dayStart, ...rest } = message;
		return rest;
	});
}

function getChatSessionJsonStorageKey(sessionId) {
	return `.skia/chat-${channelFileId(sessionId)}.json`;
}

function withoutLegacyVehicle(message) {
	if (!Object.hasOwn(message, 'vehicle')) return message;
	const { vehicle, ...record } = message;
	return record;
}

async function identifyHistoryMessages(history) {
	const occurrences = new Map();
	return Promise.all(history.map(async message => {
		if (message.id) return withoutLegacyVehicle(message);
		const { dayStart, ...original } = message;
		const signature = JSON.stringify(original);
		const count = (occurrences.get(signature) || 0) + 1;
		occurrences.set(signature, count);
		const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(signature));
		const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
		return { ...withoutLegacyVehicle(message), id: `legacy-${hash}-${count}` };
	}));
}

async function removeChannelAttachments(today, messageIds = null) {
	if (!isValidChatSessionId(today)) return;
	const prefix = channelFileId(today) + '-';
	for (const name of await listStoredFileNames('.skia/attach')) {
		if (!name.startsWith(prefix)) continue;
		const messageId = name.slice(prefix.length, prefix.length + 36);
		if (!messageIds || messageIds.has(messageId)) await removeStorageData('.skia/attach/' + name);
	}
}

function historyFiles(today, messages) {
	const files = new Map();
	for (const message of messages) {
		if (message.deleted || message.role !== 'user' || !/^[\da-f-]{36}$/i.test(message.id)) continue;
		const prefix = `.skia/attach/${channelFileId(today)}-${message.id}-`;
		for (const part of Array.isArray(message.content) ? message.content : []) {
			const file = part.attachment;
			if (typeof file?.path === 'string' && file.path.startsWith(prefix) &&
				/^\d+\.[a-z0-9]+$/i.test(file.path.slice(prefix.length))) files.set(file.path, file);
		}
		if (['webm', 'ogg', 'm4a', 'wav'].includes(message.audioExtension)) {
			const path = `.skia/transcription/${channelFileId(today)}/${message.id}.${message.audioExtension}`;
			files.set(path, { size: message.audioSize, sha256: message.audioSha256, mimeType: { webm: 'audio/webm', ogg: 'audio/ogg', m4a: 'audio/mp4', wav: 'audio/wav' }[message.audioExtension] });
		}
	}
	return files;
}

async function fileDigest(blob) {
	const hash = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
	return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

function locationMeasurement(peerId, position) {
	const sentAt = new Date(position.timestamp).toISOString();
	return { id: `position:${peerId}:${sentAt}:${position.latitude}:${position.longitude}`,
		role: 'position', peerId, sentAt,
		position: { latitude: position.latitude, longitude: position.longitude, accuracy: position.accuracy, timestamp: sentAt },
		content: '' };
}

function mergeTranscriptionHistory(previous, received) {
	const entries = new Map();
	for (const event of [...previous, ...received]) {
		if (!event || typeof event.id !== 'string' || typeof event.attemptId !== 'string' ||
			typeof event.engine !== 'string' || typeof event.state !== 'string' || typeof event.text !== 'string' ||
			typeof event.createdAt !== 'string' || !Number.isFinite(Date.parse(event.createdAt)) || entries.has(event.id)) continue;
		entries.set(event.id, event);
	}
	return [...entries.values()].sort((a, b) =>
		Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id));
}

async function syncConversation(today, received, prepareLocalChange) {
	if (!Array.isArray(received)) throw new Error('Invalid conversation history.');
	const key = getChatSessionJsonStorageKey(today);
	return navigator.locks.request(key, async () => {
		const stored = await getStorageData(key);
		const local = typeof stored === 'string' ? JSON.parse(stored) : stored ?? [];
		if (prepareLocalChange) {
			received = prepareLocalChange(await identifyHistoryMessages(local));
			if (!received.length && stored == null) return { messages: [], added: [] };
		}
		const entries = new Map();
		const added = [];
		const creation = local.find(item => item.role === 'membership' && item.action === 'created') ||
			received.find(item => item.role === 'membership' && item.action === 'created');
		for (const history of [local, received]) {
			let precedingTime = 0;
			for (let message of await identifyHistoryMessages(history)) {
				if (message?.role === 'channel' || (history === received && message?.role === 'profile')) continue;
				if (message?.role === 'license') {
					if (!creation || message.creationId !== creation.id || message.action !== 'activated' ||
						!message.id || message.deleted || !message.peerId || typeof message.licenseKey !== 'string' ||
						!message.licenseKey || !Number.isFinite(Date.parse(message.sentAt))) throw new Error('Invalid license event.');
					if (message.licenseKey === DEMO_LICENSE_KEY &&
						(message.sentAt !== creation.sentAt || message.peerId !== creation.peerId)) throw new Error('Invalid demo event.');
				}
				if (!message || typeof message.role !== 'string' ||
					!(typeof message.content === 'string' || Array.isArray(message.content))) {
					throw new Error('Invalid message in conversation history.');
				}
				const id = message.id;
				const timestamp = Date.parse(message.sentAt);
				if (Number.isFinite(timestamp)) precedingTime = timestamp;
				if (message.deleted) {
					// TODO: Verify the original author's signature if detecting tampered records becomes necessary.
					const previous = entries.get(id)?.message;
					if (message.role !== 'user' || !message.peerId || message.deletedBy !== message.peerId ||
						(previous && (previous.deleted || previous.role !== 'user' || previous.peerId !== message.peerId))) continue;
					const deleted = { id, role: 'user', peerId: message.peerId, sentAt: previous?.sentAt || message.sentAt,
						deleted: true, deletedBy: message.peerId, deletedAt: message.deletedAt, content: '***' };
					entries.set(id, { message: deleted, time: Date.parse(deleted.sentAt) || 0 });
					if (history === received) added.push(deleted);
					continue;
				}
				if (!entries.has(id)) {
					if (message.audioExtension && message.role === 'user' && message.transcriptionHistory !== undefined) {
						const events = Array.isArray(message.transcriptionHistory) ? message.transcriptionHistory : [];
						message = { ...message, transcriptionHistory: mergeTranscriptionHistory([], events) };
					}
					entries.set(id, { message, time: precedingTime });
					if (history === received) added.push(message);
				} else {
					const entry = entries.get(id);
					if (entry.message.deleted || entry.message.role !== 'user') continue;
					const original = entry.message;
					if (original.audioExtension && original.audioExtension === message.audioExtension &&
						original.peerId === message.peerId && original.audioSha256 === message.audioSha256 &&
						Array.isArray(message.transcriptionHistory) && message.transcriptionHistory.length) {
						const previous = original.transcriptionHistory || [];
						const transcriptionHistory = mergeTranscriptionHistory(previous, message.transcriptionHistory);
						if (transcriptionHistory.length > previous.length) {
							entry.message = { ...entry.message, transcriptionHistory };
						}
					}
					if (message.highlightHistory?.length) {
						const previous = entry.message.highlightHistory || [];
						const events = new Map(previous.map(event => [event.id, event]));
						for (const event of message.highlightHistory) {
							if (!events.has(event.id)) events.set(event.id, event);
						}
						if (events.size > previous.length) {
							const highlightHistory = [...events.values()].sort((a, b) =>
								a.sentAt.localeCompare(b.sentAt) || a.id.localeCompare(b.id));
							entry.message = { ...entry.message, highlightHistory };
						}
					}
					if (history === received && entry.message !== original) added.push(entry.message);
				}
			}
		}
		const messages = markChatDays([...entries.values()].sort((a, b) => {
			if (a.time !== b.time) return a.time - b.time;
			if (!a.message.id || !b.message.id) return 0;
			return a.message.id < b.message.id ? -1 : Number(a.message.id !== b.message.id);
		}).map(entry => entry.message));
		if (stored == null || JSON.stringify(messages) !== JSON.stringify(local)) {
			const record = channelRecords.get(today);
			const license = latestLicense(messages);
			const changed = record && license && record.license?.id !== license.id;
			let error = '';
			if (changed && !prepareLocalChange && license.licenseKey !== DEMO_LICENSE_KEY) {
				try { await verifyChannelKey(license.licenseKey); }
				catch (failure) {
					error = failure.message;
				}
			}
			await setStorageData(key, messages);
			if (changed) {
				record.license = license;
				record.verifiedAt = error ? 0 : Date.now();
				updateChannelStatus(record, error);
				if (!error && license.licenseKey !== DEMO_LICENSE_KEY) await saveChannelMetadata(record).catch(trigger_error);
				if (!record.error) document.dispatchEvent(new CustomEvent('channel-upgraded', { detail: today }));
			}
			if (added.some(entry => entry.role === 'position' || entry.position || entry.role === 'location-sharing')) {
				document.dispatchEvent(new CustomEvent('channel-locations-updated', { detail: today }));
			}
			for (const member of new Set(added.filter(entry => entry.role === 'membership').map(entry => entry.peerId))) {
				const latest = messages.findLast(entry => entry.role === 'membership' && entry.peerId === member);
				if (['left', 'removed', 'blocked'].includes(latest.action)) {
					document.dispatchEvent(new CustomEvent('channel-membership-removed', { detail: { today, peerId: member, messages, action: latest.action } }));
				}
			}
		}
		const deletedIds = new Set(received.filter(entry => entry.deleted && entries.get(entry.id)?.message.deleted &&
			/^[\da-f-]{36}$/i.test(entry.id)).map(entry => entry.id));
		if (deletedIds.size) {
			await removeChannelAttachments(today, deletedIds);
			for (const id of deletedIds) {
				for (const extension of ['webm', 'ogg', 'm4a', 'wav']) await removeStorageData(`.skia/transcription/${channelFileId(today)}/${id}.${extension}`);
			}
		}
		return { messages, added };
	});
}
