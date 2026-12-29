// πρώην chat-history.js
const ACTIVE_CHAT_SESSION_STORAGE_KEY = '.skia/today.htm';
const CHAT_SESSION_STORAGE_VERSION_KEY = '.skia/chat-session-storage-version.htm';
const CHAT_SESSION_STORAGE_VERSION = '1';
const MAX_CHAT_HISTORY_SESSIONS = 50;

let activeChatSessionId = '';
const channelRecords = new Map();
let openingInvitation = Boolean(initialChannelInvitation);

function isValidChatSessionId(today) {
	return typeof today === 'string' && /^\d{14}$/.test(today);
}

async function createUniqueChatSessionId() {
	const now = Date.now();
	for (let offset = 0; offset < 60; offset++) {
		const today = getTodayId(new Date(now + offset * 1000));
		if (!channelRecords.has(today) && !await chatSessionExists(today)) return today;
	}
	throw new Error('Could not allocate a channel ID. Try again shortly.');
}

async function chatSessionExists(key) {
	if (!isValidChatSessionId(key)) return false;
	const path = getChatSessionJsonStorageKey(key);
	return getStorageRoute() === 'local' ? await getStorageData(path) != null : hasStoredFile(path);
}

function channelFileId(today) {
	if (!isValidChatSessionId(today)) throw new Error('Invalid channel ID.');
	return today;
}

async function saveChannelMetadata(record) {
	const { today, creationId, creatorId, createdAt, license, verifiedAt } = record;
	const metadata = { today, creationId, creatorId, createdAt };
	if (license && license.licenseKey !== DEMO_LICENSE_KEY && verifiedAt && !record.error) {
		metadata.verifiedLicenseEventId = license.id;
		metadata.verifiedAt = verifiedAt;
	}
	await setStorageData(`.skia/channels/${channelFileId(today)}.json`, metadata);
}

async function rememberChannel(record) {
	const { today } = record;
	await saveChannelMetadata(record);
	clearTimeout(channelRecords.get(today)?.timer);
	channelRecords.set(today, record);
	updateChannelStatus(record);
}

function setActiveChannelTitle(key) {
	document.getElementById('conversation-title').textContent = key;
	document.getElementById('leave-channel-title').textContent = key || 'channel';
	document.getElementById('leave-channel-button').disabled = !key;
}

function selectChatSession(sessionId) {
	activeChatSessionId = sessionId;
	setActiveChannelTitle(sessionId);
	document.getElementById('active-group-date').textContent = formatChatHistoryDate(sessionId);
	document.dispatchEvent(new CustomEvent('active-group-changed', { detail: sessionId }));
}

async function activateChatSession(sessionId) {
	const record = channelRecords.get(sessionId);
	if (!record) throw new Error('Unknown channel.');
	selectChatSession(sessionId);
	await setStorageData(ACTIVE_CHAT_SESSION_STORAGE_KEY, sessionId);
	if (licenseBlocked(record)) updateChannelStatus(record, record.error);
	else await ensureChannelLicense(sessionId).catch(trigger_error);
}

async function createLocalChannel(name, licenseKey) {
	if (!name.trim()) throw new Error('Enter a name.');
	await navigator.locks.request('initialize-active-chat-session', async () => {
		if (activeChatSessionId || openingInvitation) return;
		const sessions = await getStoredChatSessionIds();
		if (!requestedChannelId && sessions.length) return activateChatSession(sessions[0]);
		if (requestedChannelId && (channelRecords.has(requestedChannelId) || await chatSessionExists(requestedChannelId))) {
			throw new Error('This channel ID is already in use. Reopen the setup link.');
		}

		const key = requestedChannelId || licenseKey.trim() ? await verifyChannelKey(licenseKey) : DEMO_LICENSE_KEY;
		const sessionId = requestedChannelId || await createUniqueChatSessionId();
		try {
			await savePersonalProfile(sessionId, name);
			const creation = await makeMembershipEvent('created', sessionId);
			const createdAt = Date.parse(creation.sentAt);
			const license = makeLicenseEvent(creation.id, creation.peerId, key, createdAt);
			await rememberChannel({ today: sessionId, creationId: creation.id, creatorId: creation.peerId,
				createdAt, license, verifiedAt: Date.now() });
			await setStorageData(getChatSessionJsonStorageKey(sessionId), markChatDays([creation, license]));
		} catch (error) {
			await removeStorageData(`.skia/channels/${channelFileId(sessionId)}.json`).catch(trigger_error);
			await removeStorageData(`.skia/profile-${channelFileId(sessionId)}.json`).catch(trigger_error);
			forgetChannel(sessionId);
			throw error;
		}
		requestedChannelId = '';
		initialChannelLicense = '';
		selectChatSession(sessionId);
		document.dispatchEvent(new CustomEvent('channel-storage-created', { detail: sessionId }));
		await setStorageData(ACTIVE_CHAT_SESSION_STORAGE_KEY, sessionId);
	});
}

async function initializeActiveChatSession() {
	if (openingInvitation) return '';
	const sessions = await getStoredChatSessionIds();
	if (requestedChannelId) {
		const today = requestedChannelId;
		const key = normalizeLicenseKeyValue(initialChannelLicense);
		if (isValidChatSessionId(today) && key && !channelRecords.has(today) && !await chatSessionExists(today)) {
			document.dispatchEvent(new Event('channel-required'));
			return '';
		}
		// Rescanning a setup link must never replace a different channel or its license.
		requestedChannelId = '';
		initialChannelLicense = '';
		if (key && channelRecords.get(today)?.license?.licenseKey === key) {
			await activateChatSession(today);
			return today;
		}
		trigger_error('Invalid setup link or channel ID already in use.');
	}
	const last = await getStorageData(ACTIVE_CHAT_SESSION_STORAGE_KEY);
	const storedSessionId = sessions.includes(last) ? last : sessions[0];
	if (storedSessionId) {
		await activateChatSession(storedSessionId);
		if (initialChannelLicense) {
			const key = initialChannelLicense;
			initialChannelLicense = '';
			await activateChannelLicense(storedSessionId, key).catch(trigger_error);
		}
		await setStorageData(CHAT_SESSION_STORAGE_VERSION_KEY, CHAT_SESSION_STORAGE_VERSION);
		await trimStoredChatSessions();
		console.log(`[ChatHistory] session-restored | sessionId=[private]`);
		return storedSessionId;
	}

	document.dispatchEvent(new Event('channel-required'));
	return '';
}

async function ensureActiveChatSession() {
	if (activeChatSessionId) {
		return activeChatSessionId;
	}

	return navigator.locks.request('initialize-active-chat-session', async () => {
		return activeChatSessionId || initializeActiveChatSession();
	});
}



async function getActiveChatJsonStorageKey() {
	return getChatSessionJsonStorageKey(await ensureActiveChatSession());
}

async function chatSessionHasConversation(sessionId) {
	let payload = await getStorageData(getChatSessionJsonStorageKey(sessionId));
	if (typeof payload === 'string' && payload.trim()) {
		try {
			payload = JSON.parse(payload);
		} catch (error) {
			payload = [];
		}
	}

	return Array.isArray(payload) && payload.some(message => message?.role === 'user' || message?.role === 'assistant' || message?.role === 'membership');
}

async function removeChatSessionStorage(sessionId) {
	if (!isValidChatSessionId(sessionId)) return;
	const historyKey = getChatSessionJsonStorageKey(sessionId);
	await navigator.locks.request(historyKey, async () => {
		await removeChannelAttachments(sessionId);
		await removeStorageData(`.skia/transcription/${channelFileId(sessionId)}`, { recursive: true });
		await removeStorageData(historyKey);
		await removeStorageData(`.skia/channels/${channelFileId(sessionId)}.json`);
		await removeStorageData(`.skia/invitations-${channelFileId(sessionId)}.json`);
	});
	await removeStorageData(`.skia/profile-${channelFileId(sessionId)}.json`);
	const locationKey = `.skia/locations-${channelFileId(sessionId)}.json`;
	await navigator.locks.request(locationKey, () => removeStorageData(locationKey));
}

async function getStoredChatSessionIds() {
	const sessions = [];
	for (const filename of await listStoredFileNames('.skia/channels')) {
		if (!/^\d{14}\.json$/.test(filename)) continue;
		try {
			const record = await getStorageData('.skia/channels/' + filename);
			if (!isValidChatSessionId(record?.today) || filename !== record.today + '.json' ||
				!record.creationId || !record.creatorId || !Number.isFinite(record.createdAt)) continue;
			const stored = await getStorageData(getChatSessionJsonStorageKey(record.today));
			if (stored == null) continue;
			if (!channelRecords.has(record.today)) {
				const { today, creationId, creatorId, createdAt } = record;
				const license = latestLicense(typeof stored === 'string' ? JSON.parse(stored) : stored);
				const verifiedAt = license?.id && license.id === record.verifiedLicenseEventId &&
					license.licenseKey !== DEMO_LICENSE_KEY && Number.isSafeInteger(record.verifiedAt) &&
					record.verifiedAt <= Date.now() && record.verifiedAt > Date.now() - CHANNEL_CHECK_INTERVAL
					? record.verifiedAt : 0;
				const current = { today, creationId, creatorId, createdAt, license, verifiedAt };
				channelRecords.set(today, current);
				if (verifiedAt || !license || license.licenseKey === DEMO_LICENSE_KEY) updateChannelStatus(current);
			}
			sessions.push(record);
		} catch (error) {
			trigger_error(error);
		}
	}
	return sessions.sort((a, b) => b.createdAt - a.createdAt).map(record => record.today);
}

async function trimStoredChatSessions() {
	const sessionIds = await getStoredChatSessionIds();
	if (sessionIds.length <= MAX_CHAT_HISTORY_SESSIONS) {
		return;
	}

	const retainedSessionIds = sessionIds
		.filter((sessionId) => sessionId !== activeChatSessionId)
		.slice(0, MAX_CHAT_HISTORY_SESSIONS - 1);

	if (activeChatSessionId) {
		retainedSessionIds.push(activeChatSessionId);
	}

	const retainedSessionIdSet = new Set(retainedSessionIds);
	for (const sessionId of sessionIds) {
		if (retainedSessionIdSet.has(sessionId)) {
			continue;
		}

		await removeChatSessionStorage(sessionId);
		forgetChannel(sessionId);
		console.log(`[ChatHistory] session-trimmed | sessionId=[private]`);
	}
}

async function removeInactiveEmptyChatSessions(sessionIds) {
	const retainedSessionIds = [];
	for (const sessionId of sessionIds) {
		if (sessionId === activeChatSessionId || await chatSessionHasConversation(sessionId)) {
			retainedSessionIds.push(sessionId);
			continue;
		}

		if (sessionId !== activeChatSessionId) {
			await removeChatSessionStorage(sessionId);
		}
	}

	return retainedSessionIds;
}

function formatChatHistoryDate(sessionId) {
	const date = new Date(channelRecords.get(sessionId).createdAt);
	return date.toLocaleString([], {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});
}

async function openChatSession(sessionId) {
	if (isChatSaving) return;
	await activateChatSession(sessionId);
	document.getElementById('chat-form').hidden = false;
	console.log(`[ChatHistory] session-open | sessionId=[private]`);
	closeAllModalsAndResetButtons();
	trigger_correct(`Opened channel “${document.getElementById('conversation-title').innerHTML}”.`);
	await reloadChatFromStorage();
}

async function clearActiveChannel() {
	activeChatSessionId = '';
	document.dispatchEvent(new CustomEvent('active-group-changed', { detail: '' }));
	setActiveChannelTitle('');
	document.getElementById('active-group-date').textContent = '';
	document.getElementById('chat-container').replaceChildren();
	closeAllModalsAndResetButtons();
	await removeStorageData(ACTIVE_CHAT_SESSION_STORAGE_KEY);
	await ensureActiveChatSession();
	await reloadChatFromStorage();
}

async function deleteChatSession(sessionId) {
	if (isChatSaving) return;
	if (!window.confirm('Leaving deletes the conversation on this device. Other members may keep their copies.\n\nLeave this conversation?')) return;
	const departure = await makeMembershipEvent('removed', sessionId);
	const recipients = (await getStorageData(`.skia/connected-peers-${channelFileId(sessionId)}.json`) || []).filter(id => id !== departure.peerId);
	if (recipients.length) {
		const { creationId } = channelRecords.get(sessionId);
		await setStorageData(`.skia/departure-${departure.id}.json`, { today: sessionId, creationId, departure, recipients });
	}
	await removeChatSessionStorage(sessionId);
	await removeStorageData(`.skia/connected-peers-${channelFileId(sessionId)}.json`);
	document.dispatchEvent(new CustomEvent('group-left', { detail: sessionId }));
	forgetChannel(sessionId);
	console.log(`[ChatHistory] session-delete | sessionId=[private] | wasActive=${sessionId === activeChatSessionId}`);

	if (sessionId === activeChatSessionId) await clearActiveChannel();

	trigger_correct(`You left “${sessionId}”.`);
}

/*
async function renderChatHistory() {
	const historyBox = document.getElementById('channel-history-list');
	await ensureActiveChatSession();
	const sessionIds = await removeInactiveEmptyChatSessions(await getStoredChatSessionIds());
	const list = document.createDocumentFragment();

	for (const sessionId of sessionIds) {
		const item = document.createElement('div');
		item.dataset.sessionId = sessionId;
		item.className = `chat-item${sessionId === activeChatSessionId ? ' selected' : ''}`;

		const openButton = document.createElement('a');
		openButton.href = '#';
		openButton.className = 'chat-link';
		openButton.addEventListener('click', (event) => {
			event.preventDefault();
			openChatSession(sessionId).catch(error => trigger_error(error));
		});

		const title = document.createElement('h3');
		title.textContent = sessionId;
		const date = document.createElement('small');
		date.textContent = formatChatHistoryDate(sessionId);
		openButton.append(title, date);

		const leaveButton = document.createElement('button');
		leaveButton.type = 'button';
		leaveButton.className = 'chat-delete';
		leaveButton.textContent = '🗑️';
		leaveButton.setAttribute('aria-label', `Delete ${title.textContent} from this device`);
		leaveButton.addEventListener('click', async () => {
			leaveButton.disabled = true;
			try {
				await deleteChatSession(sessionId);
			} catch (error) {
				trigger_error(error);
			} finally {
				leaveButton.disabled = false;
			}
		});
		item.append(openButton, leaveButton);
		list.appendChild(item);
	}
	historyBox.replaceChildren(list);
}
*/

document.addEventListener('DOMContentLoaded', () => {
	const leaveButton = document.getElementById('leave-channel-button');
	leaveButton.addEventListener('click', async () => {
		leaveButton.disabled = true;
		try {
			if (activeChatSessionId) await deleteChatSession(activeChatSessionId);
		} catch (error) {
			trigger_error(error);
		} finally {
			leaveButton.disabled = !activeChatSessionId;
		}
	});
});

window.ensureActiveChatSession = ensureActiveChatSession;
window.getActiveChatJsonStorageKey = getActiveChatJsonStorageKey;
